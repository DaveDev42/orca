import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import {
  AGENT_CHANGES_MAX_MS,
  type AgentConversationRow
} from '#shared/agent-conversations/agent-conversation-contracts'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'

/** One host to follow; `id` is null for this computer. */
export type AgentWatchHost = {
  id: string | null
  name: string
  /** Called again after each failure: a client keeps the address it first resolved, and a host can
   *  come back on another one. */
  connect: () => Pick<RuntimeClient, 'call'>
}

/** The last reply can be long and private, and `agent list` has it. */
export type WatchedAgent = Omit<AgentConversationRow, 'lastAssistantMessage'>

type HostRef = { id: string | null; name: string }

export type AgentWatchEvent = { at: number; host: HostRef } & (
  | { type: 'host'; status: 'connected' }
  | { type: 'host'; status: 'disconnected' | 'unsupported'; reason: string }
  | { type: 'snapshot'; agents: WatchedAgent[]; truncated: boolean }
  | {
      type: 'change'
      change: 'added' | 'updated' | 'removed'
      agent: WatchedAgent
      previousState?: WatchedAgent['state']
    }
)

type AgentWatchEventBody = AgentWatchEvent extends infer Event
  ? Event extends AgentWatchEvent
    ? Omit<Event, 'at' | 'host'>
    : never
  : never

/** The host answers just after its own deadline; a socket lost in sleep is noticed this much later. */
const CHANGES_CLIENT_GRACE_MS = 15_000
/** Lets the rows one turn end touches settle into one listing. */
const SETTLE_MS = 300
const RETRY_FIRST_MS = 2_000
const RETRY_MAX_MS = 60_000
/** An old host gains the method only when its Orca is updated. */
const UNSUPPORTED_RETRY_MS = 10 * 60_000

/** Follows one host until `signal` aborts. `emit` resolves once the line is written, so a slow
 *  reader slows the listing instead of growing memory. */
export async function watchAgentHost(
  host: AgentWatchHost,
  emit: (event: AgentWatchEvent) => Promise<void>,
  signal: AbortSignal
): Promise<void> {
  const send = (body: AgentWatchEventBody): Promise<void> =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: body is one member of the union without exactly these two fields.
    emit({ at: Date.now(), host: { id: host.id, name: host.name }, ...body } as AgentWatchEvent)
  let known: Map<string, WatchedAgent> | null = null
  let cursor: string | undefined
  let client = host.connect()
  let status: 'connected' | 'disconnected' | 'unsupported' | null = null
  let retryMs = RETRY_FIRST_MS
  while (!signal.aborted) {
    let waitMs: number
    try {
      const changes = (
        await client.call(
          'agent.changes',
          { ...(cursor === undefined ? {} : { cursor }), timeoutMs: AGENT_CHANGES_MAX_MS },
          { timeoutMs: AGENT_CHANGES_MAX_MS + CHANGES_CLIENT_GRACE_MS, signal }
        )
      ).result
      if (changes.changed || known === null) {
        if (known !== null) {
          await delayUnlessAborted(SETTLE_MS, signal)
        }
        if (signal.aborted) {
          return
        }
        const list = (await client.call('agent.list', {}, { signal })).result
        // Taken before the listing, so a change during it answers the next wait at once.
        cursor = changes.cursor
        if (status !== 'connected') {
          status = 'connected'
          await send({ type: 'host', status })
        }
        const next = new Map(list.agents.map((row) => [row.paneKey, watchedAgent(row)]))
        if (known === null) {
          await send({ type: 'snapshot', agents: [...next.values()], truncated: list.truncated })
        } else {
          for (const event of agentChanges(known, next, list.truncated)) {
            await send(event)
          }
        }
        known = list.truncated ? new Map([...(known ?? []), ...next]) : next
      }
      retryMs = RETRY_FIRST_MS
      continue
    } catch (error) {
      if (signal.aborted) {
        return
      }
      // Asks again without waiting, so a host that is back says so at once and is compared afresh.
      cursor = undefined
      client = host.connect()
      const missing = isMethodMissing(error, HOSTS_BEFORE.v1_4_328)
      if (!missing && !(error instanceof RuntimeClientError)) {
        throw error
      }
      const now = missing ? 'unsupported' : 'disconnected'
      if (status !== now) {
        status = now
        await send({
          type: 'host',
          status: now,
          reason: missing
            ? 'This Orca host cannot report agent changes yet. Update Orca on that host.'
            : error instanceof RuntimeClientError
              ? error.code
              : 'unknown'
        })
      }
      waitMs = missing ? UNSUPPORTED_RETRY_MS : retryMs
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
    }
    await delayUnlessAborted(waitMs, signal)
  }
}

function watchedAgent({
  lastAssistantMessage: _lastReply,
  ...row
}: AgentConversationRow): WatchedAgent {
  return row
}

function agentChanges(
  before: ReadonlyMap<string, WatchedAgent>,
  after: ReadonlyMap<string, WatchedAgent>,
  truncated: boolean
): Extract<AgentWatchEventBody, { type: 'change' }>[] {
  const events: Extract<AgentWatchEventBody, { type: 'change' }>[] = []
  for (const [paneKey, agent] of after) {
    const previous = before.get(paneKey)
    if (!previous) {
      events.push({ type: 'change', change: 'added', agent })
    } else if (agentChanged(previous, agent)) {
      events.push({ type: 'change', change: 'updated', agent, previousState: previous.state })
    }
  }
  // A cut-off listing can't tell a closed agent from one it left out.
  if (!truncated) {
    for (const [paneKey, agent] of before) {
      if (!after.has(paneKey)) {
        events.push({ type: 'change', change: 'removed', agent, previousState: agent.state })
      }
    }
  }
  return events
}

function agentChanged(before: WatchedAgent, after: WatchedAgent): boolean {
  return (
    before.state !== after.state ||
    before.mainAgentState !== after.mainAgentState ||
    before.workingMode !== after.workingMode ||
    before.orcaSessionId !== after.orcaSessionId ||
    // A whole turn between two listings ends in the state it started from; only the time moved.
    (after.state !== 'working' && before.updatedAt !== after.updatedAt)
  )
}
