import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import {
  AGENT_EVENTS_PAGE_MAX,
  AGENT_EVENTS_WAIT_MAX_MS,
  type AgentEvent,
  type AgentEventAgent,
  type AgentEventPosition
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  agentEventMatchesFilter,
  agentMatchesFilter,
  type AgentEventFilter
} from '#shared/agent-conversations/events/agent-event-filter'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import type { AgentEventHost } from './agent-event-hosts'
import { changeOf, type AgentEventHostLine } from './agent-event-lines'
import type { AgentOwnershipReader } from './agent-event-ownership'
import {
  AgentListComparison,
  EVENT_WAIT_CLIENT_GRACE_MS,
  listHostAgents
} from './agent-watch-compare'

const RETRY_FIRST_MS = 2_000
const RETRY_MAX_MS = 60_000
/** An old host gains the methods only when its Orca is updated. */
const UNSUPPORTED_RETRY_MS = 10 * 60_000

export type AgentHostWatch = {
  host: AgentEventHost
  filter: AgentEventFilter
  owners: AgentOwnershipReader
  /** Where to continue; null opens with a snapshot. */
  from: AgentEventPosition | null
  /** Resolves once the line is written, so a slow reader slows the reading, not grows memory. */
  emit: (line: AgentEventHostLine, at?: number) => Promise<void>
  /** Everything up to here is printed, or did not match. */
  reached: (position: AgentEventPosition) => void
}

/** Follows one host until `signal` aborts or a person turns its events off. */
export async function watchAgentHost(watch: AgentHostWatch, signal: AbortSignal): Promise<void> {
  const { host, emit } = watch
  const reader = new HostEventReader(watch)
  let connection: ReturnType<AgentEventHost['connect']> | null = null
  let down: 'disconnected' | 'unsupported' | null = null
  let retryMs = RETRY_FIRST_MS
  while (!signal.aborted) {
    if (!(await host.allowed())) {
      await emit({ type: 'host', status: 'disconnected', reason: 'session_events_off' })
      return
    }
    try {
      connection ??= host.connect()
      await reader.step(connection, signal)
      down = null
      retryMs = RETRY_FIRST_MS
      continue
    } catch (error) {
      if (signal.aborted) {
        return
      }
      connection = null
      reader.dropped()
      const missing = isMethodMissing(error, HOSTS_BEFORE.v1_4_328)
      if (!missing && !(error instanceof RuntimeClientError)) {
        throw error
      }
      const now = missing ? 'unsupported' : 'disconnected'
      if (down !== now) {
        down = now
        await emit({
          type: 'host',
          status: now,
          reason: missing
            ? 'This Orca host cannot report agent changes yet. Update Orca on that host.'
            : error instanceof RuntimeClientError
              ? error.code
              : 'unknown'
        })
      }
      await delayUnlessAborted(missing ? UNSUPPORTED_RETRY_MS : retryMs, signal)
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
    }
  }
}

/** One host's events in order, from its record or, on an old host, from comparing its listings. */
class HostEventReader {
  private position: AgentEventPosition | null
  private connected = false
  private readonly comparison = new AgentListComparison()
  private comparing = false

  constructor(private readonly watch: AgentHostWatch) {
    this.position = watch.from
  }

  dropped(): void {
    this.connected = false
    this.comparing = false
    this.comparison.dropped()
  }

  async step(client: Pick<RuntimeClient, 'call'>, signal: AbortSignal): Promise<void> {
    if (!this.comparing) {
      try {
        await this.readRecord(client, signal)
        return
      } catch (error) {
        if (!isMethodMissing(error, HOSTS_BEFORE.v1_4_330)) {
          throw error
        }
        this.comparing = true
      }
    }
    await this.compare(client, signal)
  }

  private async readRecord(
    client: Pick<RuntimeClient, 'call'>,
    signal: AbortSignal
  ): Promise<void> {
    const { emit, reached } = this.watch
    const after = this.position
    if (!after) {
      // Its end is read before the listing: a change in between is printed twice, never missed.
      const { position } = (await client.call('agent.events', { limit: 0 }, { signal })).result
      const { agents, truncated } = await listHostAgents(client, signal)
      const matching = await this.matchingAgents(agents)
      await this.sayConnected()
      reached(position)
      await emit({ type: 'snapshot', agents: matching, truncated })
      this.position = position
      return
    }
    // The first read after connecting does not wait, so a quiet host still says it is back.
    const waitMs = this.connected ? { waitMs: AGENT_EVENTS_WAIT_MAX_MS } : {}
    const page = (
      await client.call(
        'agent.events',
        { after, limit: AGENT_EVENTS_PAGE_MAX, ...waitMs },
        { timeoutMs: AGENT_EVENTS_WAIT_MAX_MS + EVENT_WAIT_CLIENT_GRACE_MS, signal }
      )
    ).result
    const matching = await this.matchingEvents(page.events)
    await this.sayConnected()
    if (page.lost) {
      await emit({ type: 'events_lost', reason: page.lost })
      this.position = null
      return
    }
    for (const event of matching) {
      reached({ record: page.position.record, seq: event.seq })
      await emit(changeOf(event), event.at)
    }
    reached(page.position)
    this.position = page.position
  }

  private async compare(client: Pick<RuntimeClient, 'call'>, signal: AbortSignal): Promise<void> {
    const { emit, filter, owners, host } = this.watch
    const found = await this.comparison.next(client, signal)
    if (signal.aborted) {
      return
    }
    await this.sayConnected({
      resumable: false,
      ...(filter.owners || filter.items ? { ownersKnown: false as const } : {})
    })
    if (!found) {
      return
    }
    if (this.position) {
      // The cursor is from a record this older Orca does not have.
      this.position = null
      await emit({ type: 'events_lost', reason: 'unsupported' })
    }
    if ('listing' in found) {
      const { agents, truncated } = found.listing
      await emit({ type: 'snapshot', agents: await this.matchingAgents(agents), truncated })
      return
    }
    const owned = await owners(
      found.changes.map(({ agent }) => agent),
      host.environmentId === null
    )
    for (const [index, { kind, previousState, entered, agent }] of found.changes.entries()) {
      if (agentEventMatchesFilter(filter, { kind, entered, agent }, owned[index])) {
        await emit({ type: 'change', change: kind, agent, previousState })
      }
    }
  }

  private async sayConnected(as: { resumable?: false; ownersKnown?: false } = {}): Promise<void> {
    if (!this.connected) {
      this.connected = true
      await this.watch.emit({ type: 'host', status: 'connected', ...as })
    }
  }

  private async matchingAgents(agents: readonly AgentEventAgent[]): Promise<AgentEventAgent[]> {
    const { filter, owners, host } = this.watch
    const owned = await owners(agents, host.environmentId === null)
    return agents.filter((_, index) => agentMatchesFilter(filter, owned[index]!))
  }

  private async matchingEvents(events: readonly AgentEvent[]): Promise<AgentEvent[]> {
    return matchingAgentEvents(this.watch, events)
  }
}

export async function matchingAgentEvents(
  { filter, owners, host }: Pick<AgentHostWatch, 'filter' | 'owners' | 'host'>,
  events: readonly AgentEvent[]
): Promise<AgentEvent[]> {
  const owned = await owners(
    events.map(({ agent }) => agent),
    host.environmentId === null
  )
  return events.filter((event, index) => agentEventMatchesFilter(filter, event, owned[index]))
}
