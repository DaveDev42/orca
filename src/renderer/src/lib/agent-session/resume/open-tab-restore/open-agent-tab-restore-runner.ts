import type {
  OpenAgentTabRestoreRun,
  OpenAgentTabRestoreSession,
  OpenAgentTabRestoreTrigger
} from '../../../../../../shared/agent-session/lifecycle/resume/open-agent-tab-restore-status'
import {
  restoreSessionEntry,
  type OpenAgentTabRestoreCandidate,
  type OpenAgentTabRestoreSelection
} from './open-agent-tab-restore-selection'

export type AgentSessionProcessScan =
  | { host: string; status: 'ok'; liveSessionIds: string[] }
  | { host: string; status: 'unavailable' }

export type PaneStartWait = 'started' | 'timeout'

export type OpenAgentTabRestoreDeps = {
  now: () => Date
  newEpoch: () => string
  select: () => OpenAgentTabRestoreSelection
  scanProcesses: (
    requests: { host: string; sessionIds: string[] }[]
  ) => Promise<AgentSessionProcessScan[]>
  /** The pane already runs this agent (a reattached PTY or a live status), so nothing starts. */
  paneRunsAgent: (candidate: OpenAgentTabRestoreCandidate) => Promise<boolean>
  /** The record a pane start consumes is still waiting. */
  recordPending: (candidate: OpenAgentTabRestoreCandidate) => boolean
  wake: (candidate: OpenAgentTabRestoreCandidate, trigger: OpenAgentTabRestoreTrigger) => void
  waitForStart: (candidate: OpenAgentTabRestoreCandidate) => Promise<PaneStartWait>
  report: (run: OpenAgentTabRestoreRun) => void
  sleep: (ms: number) => Promise<void>
}

/** Two panes at a time, a short gap between starts: dozens of tabs must not start at once. */
export const OPEN_TAB_RESTORE_CONCURRENCY = 2
export const OPEN_TAB_RESTORE_STAGGER_MS = 750
/** A started agent shows in the process table within moments; this covers a slow WSL boot. */
export const OPEN_TAB_RESTORE_VERIFY_GRACE_MS = 5_000

function groupByHost(candidates: readonly OpenAgentTabRestoreCandidate[]) {
  const byHost = new Map<string, string[]>()
  for (const candidate of candidates) {
    byHost.set(candidate.host, [...(byHost.get(candidate.host) ?? []), candidate.sessionId])
  }
  return [...byHost].map(([host, sessionIds]) => ({ host, sessionIds }))
}

function liveIndex(scans: readonly AgentSessionProcessScan[]): {
  live: (candidate: OpenAgentTabRestoreCandidate) => boolean | null
} {
  const byHost = new Map(scans.map((scan) => [scan.host, scan]))
  return {
    live: (candidate) => {
      const scan = byHost.get(candidate.host)
      return !scan || scan.status !== 'ok'
        ? null
        : scan.liveSessionIds.includes(candidate.sessionId)
    }
  }
}

/** Sessions this window is starting right now, across runs: a WSL return during a launch run must not start them twice. */
const inFlightSessionIds = new Set<string>()

export function resetOpenAgentTabRestoreInFlightForTests(): void {
  inFlightSessionIds.clear()
}

export async function runOpenAgentTabRestore(
  trigger: OpenAgentTabRestoreTrigger,
  deps: OpenAgentTabRestoreDeps,
  distro?: string
): Promise<OpenAgentTabRestoreRun> {
  const run: OpenAgentTabRestoreRun = {
    epoch: deps.newEpoch(),
    trigger,
    ...(distro ? { distro } : {}),
    state: 'running',
    startedAt: deps.now().toISOString(),
    sessions: []
  }
  const results = new Map<string, OpenAgentTabRestoreSession>()
  const publish = (state: OpenAgentTabRestoreRun['state']): void => {
    run.state = state
    run.sessions = [...results.values()]
    if (state === 'complete') {
      run.completedAt = deps.now().toISOString()
    }
    deps.report({ ...run, sessions: [...run.sessions] })
  }
  const settle = (
    candidate: OpenAgentTabRestoreCandidate,
    outcome: OpenAgentTabRestoreSession['outcome'],
    reason?: string
  ): void => {
    results.set(candidate.paneKey, restoreSessionEntry(candidate, outcome, deps.now(), reason))
  }
  publish('running')

  const selection = deps.select()
  for (const { candidate, reason } of selection.skipped) {
    settle(candidate, 'skipped', reason)
  }
  const before = liveIndex(await deps.scanProcesses(groupByHost(selection.candidates)))
  const toStart: OpenAgentTabRestoreCandidate[] = []
  for (const candidate of selection.candidates) {
    const live = before.live(candidate)
    if (live === null) {
      // Unknown means "maybe running": starting it could fork the conversation.
      settle(candidate, 'skipped', 'live-check-failed')
    } else if (live) {
      settle(candidate, 'already-running', 'process')
    } else if (inFlightSessionIds.has(candidate.sessionId)) {
      settle(candidate, 'skipped', 'in-progress')
    } else if (await deps.paneRunsAgent(candidate)) {
      settle(candidate, 'already-running', 'pane')
    } else {
      toStart.push(candidate)
    }
  }
  publish('running')

  const waited = new Map<string, PaneStartWait | 'pane-restore'>()
  const queue = [...toStart]
  const worker = async (): Promise<void> => {
    for (let candidate = queue.shift(); candidate; candidate = queue.shift()) {
      inFlightSessionIds.add(candidate.sessionId)
      try {
        if (!deps.recordPending(candidate)) {
          // The pane's own restore took the record first (a visible tab on launch).
          waited.set(candidate.paneKey, 'pane-restore')
          continue
        }
        deps.wake(candidate, trigger)
        waited.set(candidate.paneKey, await deps.waitForStart(candidate))
        await deps.sleep(OPEN_TAB_RESTORE_STAGGER_MS)
      } finally {
        inFlightSessionIds.delete(candidate.sessionId)
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(OPEN_TAB_RESTORE_CONCURRENCY, toStart.length) }, worker)
  )

  if (toStart.length > 0) {
    await deps.sleep(OPEN_TAB_RESTORE_VERIFY_GRACE_MS)
    const after = liveIndex(await deps.scanProcesses(groupByHost(toStart)))
    for (const candidate of toStart) {
      const how = waited.get(candidate.paneKey)
      const live = after.live(candidate)
      if (live) {
        settle(candidate, 'resumed', how === 'pane-restore' ? 'pane-restore' : undefined)
      } else if (live === null) {
        settle(candidate, how === 'timeout' ? 'failed' : 'resumed', 'unverified')
      } else {
        settle(candidate, 'failed', how === 'timeout' ? 'start-timeout' : 'not-live')
      }
    }
  }
  publish('complete')
  return run
}
