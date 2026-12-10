/** What a launch or WSL return restored, readable from `orca status --json` (`agentRestore`) and
 *  as one `agent-restore` line per state change in daemon.log. Ids and outcomes only: no prompts. */

export const OPEN_AGENT_TAB_RESTORE_STATUS_VERSION = 1

export type OpenAgentTabRestoreTrigger = 'app-start' | 'wsl-reconnect'

export type OpenAgentTabRestoreOutcome = 'resumed' | 'already-running' | 'skipped' | 'failed'

export type OpenAgentTabRestoreSession = {
  paneKey: string
  tabId: string
  worktreeId: string
  agent: string
  sessionId: string
  /** `local`, or `wsl:<distro>` for a pane whose agent runs inside a WSL distro. */
  host: string
  /** Where the agent keeps its transcript, so a caller can read whether the user wrote since. */
  transcriptPath?: string
  outcome: OpenAgentTabRestoreOutcome
  reason?: string
  at: string
}

export type OpenAgentTabRestoreRun = {
  epoch: string
  trigger: OpenAgentTabRestoreTrigger
  /** The distro whose return started a `wsl-reconnect` run. */
  distro?: string
  state: 'running' | 'complete'
  startedAt: string
  completedAt?: string
  sessions: OpenAgentTabRestoreSession[]
}

export type OpenAgentTabRestoreStatus = {
  version: typeof OPEN_AGENT_TAB_RESTORE_STATUS_VERSION
  /** New for each main-process start, so a reader can tell this launch's runs from a stale copy. */
  bootId: string
  appStartedAt: string
  enabled: boolean
  runs: OpenAgentTabRestoreRun[]
}

export const OPEN_AGENT_TAB_RESTORE_MAX_RUNS = 8
const MAX_SESSIONS = 200
const MAX_FIELD = 512
const OUTCOMES: ReadonlySet<string> = new Set(['resumed', 'already-running', 'skipped', 'failed'])

function text(value: unknown, max = MAX_FIELD): string | null {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null
}

/** Accepts a renderer report only in the documented shape; anything else is dropped. */
export function sanitizeOpenAgentTabRestoreRun(value: unknown): OpenAgentTabRestoreRun | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
  const run = value as Record<string, unknown>
  const epoch = text(run.epoch, 64)
  const startedAt = text(run.startedAt, 40)
  const trigger =
    run.trigger === 'app-start' || run.trigger === 'wsl-reconnect' ? run.trigger : null
  const state = run.state === 'running' || run.state === 'complete' ? run.state : null
  if (!epoch || !startedAt || !trigger || !state || !Array.isArray(run.sessions)) {
    return null
  }
  const sessions: OpenAgentTabRestoreSession[] = []
  for (const raw of run.sessions.slice(0, MAX_SESSIONS)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const paneKey = text(entry.paneKey)
    const tabId = text(entry.tabId)
    const worktreeId = text(entry.worktreeId, 2048)
    const agent = text(entry.agent, 64)
    const sessionId = text(entry.sessionId)
    const host = text(entry.host, 128)
    const at = text(entry.at, 40)
    const outcome =
      typeof entry.outcome === 'string' && OUTCOMES.has(entry.outcome) ? entry.outcome : null
    if (!paneKey || !tabId || !worktreeId || !agent || !sessionId || !host || !at || !outcome) {
      continue
    }
    const reason = text(entry.reason, 80)
    const transcriptPath = text(entry.transcriptPath, 2048)
    sessions.push({
      paneKey,
      tabId,
      worktreeId,
      agent,
      sessionId,
      host,
      ...(transcriptPath ? { transcriptPath } : {}),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
      outcome: outcome as OpenAgentTabRestoreOutcome,
      ...(reason ? { reason } : {}),
      at
    })
  }
  const distro = text(run.distro, 128)
  const completedAt = text(run.completedAt, 40)
  return {
    epoch,
    trigger,
    ...(distro ? { distro } : {}),
    state,
    startedAt,
    ...(completedAt ? { completedAt } : {}),
    sessions
  }
}

/** The daemon.log line: short ids, counts and outcomes, no paths. */
export function openAgentTabRestoreLogLine(
  run: OpenAgentTabRestoreRun,
  bootId: string,
  now: Date
): string {
  const counts: Record<string, number> = {}
  for (const session of run.sessions) {
    counts[session.outcome] = (counts[session.outcome] ?? 0) + 1
  }
  return JSON.stringify({
    src: 'main',
    ts: now.toISOString(),
    pid: process.pid,
    event: 'agent-restore',
    bootId,
    epoch: run.epoch,
    trigger: run.trigger,
    ...(run.distro ? { distro: run.distro } : {}),
    state: run.state,
    startedAt: run.startedAt,
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    counts,
    sessions: run.sessions.map((session) => ({
      paneKey: session.paneKey,
      sessionId: session.sessionId.slice(0, 8),
      host: session.host,
      outcome: session.outcome,
      ...(session.reason ? { reason: session.reason } : {})
    }))
  })
}
