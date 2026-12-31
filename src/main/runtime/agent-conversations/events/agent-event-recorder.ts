import type {
  AgentEventAgent,
  AgentEventsResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import type {
  AgentEventSessionIds,
  AgentEventsQuery,
  AgentEventStore,
  NewAgentEvent,
  RecordedPane
} from './agent-event-store'
import type { DeletedConversations } from './agent-event-deletions'

/** Rows one turn end touches settle into one commit, and a new agent usually has its ID by then. */
const COMMIT_DELAY_MS = 150
/** A pane that loses its row can still go to sleep, or carry on as the chat's next session. */
const CLOSE_DELAY_MS = 1_500
/** Titles come in bursts, and every open agent is named again for one. */
const RENAME_DELAY_MS = 2_000
/** Saved terminals and chats are back by then; later sweeps find slept agents that were closed. */
const FIRST_SWEEP_MS = 30_000
const SWEEP_MS = 60_000

export type ObservedStatus = Pick<
  AgentStatusIpcPayload,
  | 'paneKey'
  | 'state'
  | 'stateStartedAt'
  | 'mainAgent'
  | 'workingMode'
  | 'orcaSessionId'
  | 'providerSession'
  | 'restoredUnconfirmed'
>

export type AgentEventSource<Status extends ObservedStatus> = {
  /** The pane's confirmed or restored status; null when this host does not report it. */
  statusOf: (paneKey: string) => Status | null
  statuses: () => Status[]
  /** One reader names one batch of agents. */
  describer: () => (status: Status) => { agent: AgentEventAgent; ids: AgentEventSessionIds }
  /** Only the names, which change without a status. */
  namer: () => (status: Status, last: AgentEventAgent) => string | null
  /** The agent is still open although it has no status now: asleep, or a chat not read yet. */
  isOpenWithoutStatus: (paneKey: string, agent: AgentEventAgent) => boolean
  onStatusChange: (listener: (paneKey: string) => void) => () => void
  onNamesChange: (listener: () => void) => () => void
  onDeleted: (listener: (deleted: DeletedConversations) => void) => () => void
}

/** Tool calls and heartbeats inside one state leave it the same, and cost no more than this. */
function signatureOf(status: ObservedStatus): string {
  return JSON.stringify([
    status.state,
    status.state === 'working' ? null : status.stateStartedAt,
    status.mainAgent?.state,
    status.workingMode,
    status.orcaSessionId,
    status.providerSession?.id
  ])
}

/** A chat keeps its tab when its process is lost mid-turn, but no turn end will come for it. */
function lostItsTurn({ kind, state }: AgentEventAgent): boolean {
  return kind === 'chat' && state !== 'done'
}

/** Writes each status change of this host's own agents before telling the readers that wait. */
export class AgentEventRecorder<Status extends ObservedStatus> {
  private readonly panes: Map<string, RecordedPane>
  /** Panes last recorded by an earlier run and not seen since. */
  private readonly unseen: Set<string>
  private readonly seedOnly: boolean
  private readonly signatures = new Map<string, string>()
  private readonly queue = new Map<string, { status: Status; at: number }[]>()
  private readonly closing = new Map<string, NodeJS.Timeout>()
  private readonly deletedIds = new Set<string>()
  private readonly waiters = new Set<() => void>()
  private readonly detach: (() => void)[]
  private readonly timers = new Set<NodeJS.Timeout>()
  private committing = false
  private renaming = false
  private failed = false

  constructor(
    private readonly source: AgentEventSource<Status>,
    private readonly store: AgentEventStore,
    private readonly startedAt = Date.now()
  ) {
    this.panes = store.panes()
    this.unseen = new Set(this.panes.keys())
    this.seedOnly = store.isNew()
    store.prune()
    this.detach = [
      source.onDeleted((deleted) => this.forget(deleted)),
      source.onStatusChange((paneKey) => this.observe(paneKey)),
      source.onNamesChange(() => this.nameLater())
    ]
    for (const status of source.statuses()) {
      this.observe(status.paneKey, status)
    }
    this.commit()
    this.later(FIRST_SWEEP_MS, () => this.sweep())
  }

  read(query: AgentEventsQuery): AgentEventsResult {
    this.commit()
    return this.store.read(query)
  }

  /** Resolves when an event was recorded, at the deadline, or when the caller leaves. */
  untilRecorded(timeoutMs: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        this.waiters.delete(finish)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      this.waiters.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
      if (signal?.aborted) {
        finish()
      }
    })
  }

  /** What is still closing is left to the next start, which cannot mistake a shutdown for it. */
  dispose(): void {
    this.detach.forEach((detach) => detach())
    this.commit()
    for (const timer of [...this.timers, ...this.closing.values()]) {
      clearTimeout(timer)
    }
    this.waiters.forEach((wake) => wake())
    this.store.close()
  }

  private observe(paneKey: string, status = this.source.statusOf(paneKey)): void {
    if (!status) {
      if (this.panes.has(paneKey) || this.queue.has(paneKey)) {
        this.closeLater(paneKey)
      }
      return
    }
    // A restored state nothing has confirmed yet is not something that happened.
    if (status.restoredUnconfirmed) {
      return
    }
    clearTimeout(this.closing.get(paneKey))
    this.closing.delete(paneKey)
    const signature = signatureOf(status)
    if (this.signatures.get(paneKey) === signature) {
      return
    }
    this.signatures.set(paneKey, signature)
    const queued = this.queue.get(paneKey) ?? []
    queued.push({ status, at: Date.now() })
    this.queue.set(paneKey, queued)
    if (!this.committing) {
      this.committing = true
      this.later(COMMIT_DELAY_MS, () => this.commit())
    }
  }

  private commit(): void {
    this.committing = false
    if (this.queue.size === 0) {
      return
    }
    const batch = [...this.queue]
    this.queue.clear()
    const describe = this.source.describer()
    const events: NewAgentEvent[] = []
    const changed = new Map<string, RecordedPane | null>()
    for (const [paneKey, observed] of batch) {
      let latest: NewAgentEvent | null = null
      for (const { status, at } of observed) {
        const last = this.panes.get(paneKey)
        const { agent, ids } = describe(status)
        if ([agent.orcaSessionId, ids.chat, ids.provider].some((id) => this.isDeleted(id))) {
          continue
        }
        const next = { agent, ids, stateStartedAt: status.stateStartedAt }
        const from = last ?? this.takePredecessor(paneKey, agent, changed)
        const event = this.eventBetween(from, next, at, this.unseen.has(paneKey))
        this.unseen.delete(paneKey)
        this.panes.set(paneKey, next)
        if (event || !last) {
          changed.set(paneKey, next)
        }
        if (!event || (this.seedOnly && status.stateStartedAt < this.startedAt)) {
          continue
        }
        if (event.kind === 'named' && latest) {
          latest.agent = agent
          continue
        }
        latest = event
        events.push(event)
      }
    }
    this.write(events, changed)
  }

  /** A chat's /clear moves it to a new session and pane: the same agent, not a second one. */
  private takePredecessor(
    paneKey: string,
    agent: AgentEventAgent,
    changed: Map<string, RecordedPane | null>
  ): RecordedPane | undefined {
    if (agent.kind !== 'chat') {
      return undefined
    }
    for (const [key, pane] of this.panes) {
      if (key !== paneKey && pane.agent.orcaSessionId === agent.orcaSessionId) {
        this.dropPane(key)
        changed.set(key, null)
        return pane
      }
    }
    return undefined
  }

  private eventBetween(
    last: RecordedPane | undefined,
    next: RecordedPane,
    at: number,
    acrossRestart: boolean
  ): NewAgentEvent | null {
    const { agent, ids } = next
    const lastId = last?.agent.orcaSessionId ?? null
    if (last && (ids.provider === null || ids.provider === last.ids.provider)) {
      // A report can come before its names do; the conversation still has them.
      agent.orcaSessionId ??= lastId
      agent.title ??= last.agent.title
    }
    const base = {
      at,
      previousState: last?.agent.state ?? null,
      agent,
      ids,
      ...((acrossRestart || !last) && next.stateStartedAt < this.startedAt
        ? { late: true as const }
        : {})
    }
    if (!last || (lastId !== null && lastId !== agent.orcaSessionId)) {
      return { ...base, kind: 'opened', entered: true }
    }
    const before = last.agent
    const entered =
      before.state !== agent.state ||
      // A whole turn can pass between two reports of one state; only the time tells.
      (agent.state !== 'working' && next.stateStartedAt > last.stateStartedAt)
    if (
      entered ||
      before.mainAgentState !== agent.mainAgentState ||
      before.workingMode !== agent.workingMode
    ) {
      return { ...base, kind: 'status', entered }
    }
    return this.namedEvent(last, next, at)
  }

  private namedEvent(last: RecordedPane, next: RecordedPane, at: number): NewAgentEvent | null {
    const { title, orcaSessionId, dispatchId } = last.agent
    const { agent, ids } = next
    if (
      title === agent.title &&
      orcaSessionId === agent.orcaSessionId &&
      dispatchId === agent.dispatchId
    ) {
      return null
    }
    return {
      at,
      kind: 'named',
      previousState: last.agent.state,
      entered: false,
      before: { title, ...(dispatchId ? { dispatchId } : {}) },
      agent,
      ids
    }
  }

  private closeLater(paneKey: string): void {
    if (this.closing.has(paneKey)) {
      return
    }
    const timer = setTimeout(() => {
      this.closing.delete(paneKey)
      this.commit()
      this.closeGone([paneKey])
    }, CLOSE_DELAY_MS)
    timer.unref?.()
    this.closing.set(paneKey, timer)
  }

  private closeGone(paneKeys: Iterable<string>): void {
    const events: NewAgentEvent[] = []
    const gone = new Map<string, null>()
    for (const paneKey of paneKeys) {
      const pane = this.panes.get(paneKey)
      if (
        !pane ||
        this.source.statusOf(paneKey) ||
        (!lostItsTurn(pane.agent) && this.source.isOpenWithoutStatus(paneKey, pane.agent))
      ) {
        continue
      }
      events.push({
        at: Date.now(),
        kind: 'closed',
        previousState: pane.agent.state,
        entered: false,
        agent: pane.agent,
        ids: pane.ids,
        ...(this.unseen.has(paneKey) ? { late: true as const } : {})
      })
      gone.set(paneKey, null)
      this.dropPane(paneKey)
    }
    this.write(events, gone)
  }

  private sweep(): void {
    this.closeGone([...this.panes.keys()].filter((paneKey) => !this.closing.has(paneKey)))
    this.later(SWEEP_MS, () => this.sweep())
  }

  private nameLater(): void {
    if (!this.renaming) {
      this.renaming = true
      this.later(RENAME_DELAY_MS, () => this.nameAgain())
    }
  }

  private nameAgain(): void {
    this.renaming = false
    this.commit()
    const nameOf = this.source.namer()
    const at = Date.now()
    const events: NewAgentEvent[] = []
    const changed = new Map<string, RecordedPane>()
    for (const [paneKey, last] of this.panes) {
      const status = this.unseen.has(paneKey) ? null : this.source.statusOf(paneKey)
      const title = status && nameOf(status, last.agent)
      if (!title || title === last.agent.title) {
        continue
      }
      const next = { ...last, agent: { ...last.agent, title } }
      const event = this.namedEvent(last, next, at)
      if (event) {
        events.push(event)
        changed.set(paneKey, next)
        this.panes.set(paneKey, next)
      }
    }
    this.write(events, changed)
  }

  private forget(deleted: DeletedConversations): void {
    this.commit()
    deleted.sessionIds.forEach((id) => this.deletedIds.add(id))
    const gone = new Map<string, null>()
    for (const [paneKey, { agent, ids }] of this.panes) {
      const { provider } = ids
      if (
        [agent.orcaSessionId, ids.chat, provider].some((id) => this.isDeleted(id)) ||
        (provider && deleted.transcriptPaths.some((path) => path.includes(provider)))
      ) {
        gone.set(paneKey, null)
        this.dropPane(paneKey)
      }
    }
    this.write([], gone)
    this.guarded(() => this.store.forget(deleted))
  }

  private isDeleted(id: string | null): boolean {
    return id !== null && this.deletedIds.has(id)
  }

  private dropPane(paneKey: string): void {
    this.panes.delete(paneKey)
    this.signatures.delete(paneKey)
    this.unseen.delete(paneKey)
    clearTimeout(this.closing.get(paneKey))
    this.closing.delete(paneKey)
  }

  private write(
    events: readonly NewAgentEvent[],
    panes: ReadonlyMap<string, RecordedPane | null>
  ): void {
    if (events.length === 0 && panes.size === 0) {
      return
    }
    this.guarded(() => this.store.write(events, panes))
    if (events.length > 0) {
      this.waiters.forEach((wake) => wake())
    }
  }

  /** Status keeps working when the record cannot be written; readers hear of the loss later. */
  private guarded(write: () => void): void {
    try {
      write()
      this.failed = false
    } catch (error) {
      if (!this.failed) {
        console.warn('[agent-events] could not write the session event record', error)
      }
      this.failed = true
    }
  }

  private later(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      run()
    }, ms)
    timer.unref?.()
    this.timers.add(timer)
  }
}

export type AgentEventReader = Pick<AgentEventRecorder<ObservedStatus>, 'read' | 'untilRecorded'>
