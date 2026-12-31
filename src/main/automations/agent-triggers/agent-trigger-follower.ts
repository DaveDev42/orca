// Follows one host's session events for every automation that listens there, with one waiting request.
import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import {
  AGENT_EVENTS_PAGE_MAX,
  AGENT_EVENTS_WAIT_MAX_MS,
  type AgentEventAgent,
  type AgentEventOwnership,
  type AgentEventsResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import type { AgentTriggerHostReads } from './agent-trigger-hosts'
import {
  pendingAfterEvents,
  pendingAfterLoss,
  type AgentTriggerHostName,
  type AgentTriggerListener
} from './agent-trigger-match'
import type { OwnSessionTest } from './agent-trigger-own-sessions'
import type { AgentTriggerPlaces } from './agent-trigger-places'
import type { AgentTriggerPlace, PendingAgentRun } from './agent-trigger-state'

const RETRY_FIRST_MS = 2_000
const RETRY_MAX_MS = 60_000
/** An old host gains the record only when its Orca is updated. */
const UNSUPPORTED_RETRY_MS = 10 * 60_000

export type AgentTriggerFollowerDeps = {
  /** Who listens on the host now, asked before every connection: a server switched off has nobody. */
  listeners(hostKey: string): Promise<readonly AgentTriggerListener[]>
  places: AgentTriggerPlaces
  reads: AgentTriggerHostReads
  owners(agents: readonly AgentEventAgent[], here: boolean): Promise<AgentEventOwnership[]>
  ownSessions(): OwnSessionTest
  deliver(automationId: string, run: PendingAgentRun): Promise<void>
  now(): number
}

type PlacedListener = { listener: AgentTriggerListener; place: AgentTriggerPlace }

export class AgentTriggerFollower {
  /** Its Orca keeps no record of session events. */
  tooOld = false
  private connected = false
  private waiting: AbortController | null = null
  private readonly delivering = new Set<string>()

  constructor(
    private readonly host: AgentTriggerHostName,
    private readonly deps: AgentTriggerFollowerDeps
  ) {}

  /** Ends the wait, so an automation that just began listening gets its place now. */
  wake(): void {
    this.waiting?.abort()
  }

  /** Runs until `signal` aborts or nobody listens here. */
  async follow(signal: AbortSignal): Promise<void> {
    let retryMs = RETRY_FIRST_MS
    while (!signal.aborted) {
      this.waiting = new AbortController()
      const woken = this.waiting.signal
      try {
        if (!(await this.step(AbortSignal.any([signal, woken])))) {
          return
        }
        this.connected = true
        this.tooOld = false
        retryMs = RETRY_FIRST_MS
      } catch (error) {
        if (signal.aborted) {
          return
        }
        if (woken.aborted) {
          continue
        }
        // What is owed waits too: it may no longer be so once the host answers again.
        this.connected = false
        this.tooOld = isMethodMissing(error, HOSTS_BEFORE.v1_4_330)
        await delayUnlessAborted(this.tooOld ? UNSUPPORTED_RETRY_MS : retryMs, signal)
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
      }
    }
  }

  private async step(signal: AbortSignal): Promise<boolean> {
    const { deps, host } = this
    const listening = await deps.listeners(host.key)
    if (listening.length === 0) {
      return false
    }
    const unplaced = listening.filter(({ automation }) => !deps.places.get(automation.id, host.key))
    if (unplaced.length > 0) {
      const { position } = await deps.reads.events({ limit: 0 }, signal)
      const fresh = await this.stillListening(unplaced)
      deps.places.set(
        host.key,
        new Map(fresh.map(({ automation }) => [automation.id, { ...position, pending: [] }]))
      )
      return true
    }
    const placed = listening.flatMap((listener): PlacedListener[] => {
      const place = deps.places.get(listener.automation.id, host.key)
      return place ? [{ listener, place }] : []
    })
    const records = new Set(placed.map(({ place }) => place.record))
    for (const record of records) {
      // Places in two records can't be read at once, and only one of the records still grows.
      const reading = placed.filter(({ place }) => place.record === record)
      await this.read(reading, record, records.size === 1, signal)
    }
    return true
  }

  /** Reads once from whoever is furthest behind; the others skip what they have had. */
  private async read(
    reading: readonly PlacedListener[],
    record: string,
    mayWait: boolean,
    signal: AbortSignal
  ): Promise<void> {
    const seq = Math.min(...reading.map(({ place }) => place.seq))
    const abreast = mayWait && reading.every(({ place }) => place.seq === seq)
    const waitMs = abreast && this.connected ? this.waitMs(reading) : 0
    const page = await this.deps.reads.events(
      { after: { record, seq }, limit: AGENT_EVENTS_PAGE_MAX, ...(waitMs > 0 ? { waitMs } : {}) },
      signal
    )
    const behind = reading.filter(({ place }) => place.seq === seq)
    await (page.lost
      ? this.takeLoss(behind.map(asListener), page, signal)
      : this.takeEvents(reading.map(asListener), page))
  }

  /** Until the next owed run is due; one being handed over or tried again is no reason to hurry. */
  private waitMs(placed: readonly PlacedListener[]): number {
    const due = placed.flatMap(({ listener, place }) =>
      place.pending
        .filter((run) => !this.delivering.has(this.deliveryKey(listener.automation.id, run)))
        .map((run) => run.dueAt)
    )
    return Math.ceil(
      Math.min(AGENT_EVENTS_WAIT_MAX_MS, Math.max(0, Math.min(...due) - this.deps.now()))
    )
  }

  /** The switch may have been turned off, or an automation paused, while the host answered. */
  private async stillListening(
    before: readonly AgentTriggerListener[]
  ): Promise<AgentTriggerListener[]> {
    const ids = new Set(before.map(({ automation }) => automation.id))
    return (await this.deps.listeners(this.host.key)).filter(({ automation }) =>
      ids.has(automation.id)
    )
  }

  private async takeEvents(
    reading: readonly AgentTriggerListener[],
    page: AgentEventsResult
  ): Promise<void> {
    const { deps, host } = this
    const listeners = await this.stillListening(reading)
    const ownership = await this.ownershipOf(
      listeners,
      page.events.map(({ agent }) => agent)
    )
    const isOwn = page.events.length > 0 ? deps.ownSessions() : null
    const { record } = page.position
    const now = deps.now()
    const next = new Map<string, AgentTriggerPlace>()
    for (const listener of listeners) {
      const { automation } = listener
      const place = deps.places.get(automation.id, host.key)
      // Its place can't have moved to another record meanwhile, but it can have been forgotten.
      if (!place || place.record !== record) {
        continue
      }
      const heard = page.events.flatMap((event, index) =>
        event.seq > place.seq
          ? [
              {
                event,
                ownership: ownership[index] ?? {},
                own: isOwn?.(automation, event.agent, host.environmentId === null) ?? false
              }
            ]
          : []
      )
      if (heard.length > 0 || page.position.seq > place.seq) {
        const seq = Math.max(place.seq, page.position.seq)
        const pending = pendingAfterEvents(place.pending, listener, host, record, heard, now)
        next.set(automation.id, { record, seq, pending })
      }
    }
    if (next.size > 0) {
      deps.places.set(host.key, next)
    }
    // Only at the end of the record is a session known to still be where its last event left it.
    if (!page.more) {
      this.handOverDue(listeners, page.position)
    }
  }

  private async takeLoss(
    behind: readonly AgentTriggerListener[],
    page: AgentEventsResult,
    signal: AbortSignal
  ): Promise<void> {
    const { deps, host } = this
    // The place is read before the listing, so a change in between is heard twice, never missed.
    const { agents } = await deps.reads.agents(signal)
    const listeners = await this.stillListening(behind)
    const ownership = await this.ownershipOf(listeners, agents)
    const isOwn = deps.ownSessions()
    const now = deps.now()
    deps.places.set(
      host.key,
      new Map(
        listeners.map((listener) => {
          const open = agents.map((agent, index) => ({
            agent,
            ownership: ownership[index] ?? {},
            own: isOwn(listener.automation, agent, host.environmentId === null)
          }))
          const pending = pendingAfterLoss(listener, host, page.position, open, now)
          return [listener.automation.id, { ...page.position, pending }]
        })
      )
    )
  }

  private async ownershipOf(
    listeners: readonly AgentTriggerListener[],
    agents: readonly AgentEventAgent[]
  ): Promise<AgentEventOwnership[]> {
    const asked = listeners.some(({ rules }) => rules.some(({ owners, items }) => owners || items))
    return asked && agents.length > 0
      ? await this.deps.owners(agents, this.host.environmentId === null)
      : []
  }

  private handOverDue(
    listeners: readonly AgentTriggerListener[],
    end: AgentEventsResult['position']
  ): void {
    const { deps, host } = this
    for (const { automation } of listeners) {
      const place = deps.places.get(automation.id, host.key)
      if (!place || place.record !== end.record || place.seq !== end.seq) {
        continue
      }
      for (const run of place.pending.filter(({ dueAt }) => dueAt <= deps.now())) {
        void this.handOver(automation.id, run)
      }
    }
  }

  /** The owed run is forgotten only once the automation has it, or tried again a minute later. */
  private async handOver(automationId: string, run: PendingAgentRun): Promise<void> {
    const { deps, host } = this
    const key = this.deliveryKey(automationId, run)
    if (this.delivering.has(key)) {
      return
    }
    this.delivering.add(key)
    const isThis = (other: PendingAgentRun) => this.deliveryKey(automationId, other) === key
    try {
      await deps.deliver(automationId, run)
      deps.places.updatePending(automationId, host.key, (all) => all.filter((o) => !isThis(o)))
    } catch (error) {
      console.warn('[agent-triggers] could not start an automation on a session event', error)
      const dueAt = deps.now() + RETRY_MAX_MS
      deps.places.updatePending(automationId, host.key, (all) =>
        all.map((other) => (isThis(other) ? { ...other, dueAt } : other))
      )
    } finally {
      this.delivering.delete(key)
    }
  }

  private deliveryKey(automationId: string, { event }: PendingAgentRun): string {
    return `${automationId} ${event.triggerId} ${event.key}`
  }
}

const asListener = ({ listener }: PlacedListener): AgentTriggerListener => listener
