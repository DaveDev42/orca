import { beforeEach, describe, expect, it } from 'vitest'
import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { selectOpenAgentTabRestoreCandidates } from './open-agent-tab-restore-selection'
import {
  resetOpenAgentTabRestoreInFlightForTests,
  runOpenAgentTabRestore,
  type AgentSessionProcessScan,
  type OpenAgentTabRestoreDeps
} from './open-agent-tab-restore-runner'

function record(
  tabId: string,
  worktreeId: string,
  sessionId: string,
  extra: Partial<SleepingAgentSessionRecord> = {}
): SleepingAgentSessionRecord {
  return {
    paneKey: `${tabId}:leaf-1`,
    tabId,
    worktreeId,
    agent: 'claude',
    providerSession: { key: 'session_id', id: sessionId },
    prompt: '',
    state: 'done',
    capturedAt: 1,
    updatedAt: 1,
    origin: 'quit',
    restoreOnTabOpenOnly: true,
    ...extra
  }
}

const WSL = 'repo::\\\\wsl.localhost\\Ubuntu\\home\\dave\\a'
const WIN = 'repo::C:/work/b'
const hostOf = (r: SleepingAgentSessionRecord) =>
  r.connectionId
    ? { excluded: 'ssh-remote' }
    : { host: r.worktreeId === WSL ? 'wsl:Ubuntu' : 'local' }

function select(
  records: SleepingAgentSessionRecord[],
  trigger: 'app-start' | 'wsl-reconnect' = 'app-start'
) {
  return selectOpenAgentTabRestoreCandidates({
    records: Object.fromEntries(records.map((r) => [r.paneKey, r])),
    openTabIdsByWorktree: { [WSL]: [{ id: 't1' }, { id: 't2' }], [WIN]: [{ id: 't3' }] },
    hostOf,
    trigger,
    ...(trigger === 'wsl-reconnect' ? { distro: 'ubuntu' } : {})
  })
}

describe('selectOpenAgentTabRestoreCandidates', () => {
  it('takes every open tab of every workspace and leaves closed tabs and explicit sleep alone', () => {
    const { candidates, skipped } = select([
      record('t1', WSL, 'aaaaaaaa-1'),
      record('t3', WIN, 'bbbbbbbb-2', { origin: 'live', restoreOnTabOpenOnly: undefined }),
      record('gone', WIN, 'cccccccc-3'),
      record('t2', WSL, 'dddddddd-4', { origin: 'worktree-sleep' }),
      record('t2', WSL, 'eeeeeeee-5', { agent: 'codex', paneKey: 't2:leaf-2' })
    ])
    expect(candidates.map((c) => [c.tabId, c.host])).toEqual([
      ['t1', 'wsl:Ubuntu'],
      ['t3', 'local']
    ])
    expect(skipped).toEqual([])
  })

  it('keeps one pane per session, the newest record, and reports excluded hosts', () => {
    const { candidates, skipped } = select([
      record('t1', WSL, 'aaaaaaaa-1', { capturedAt: 5 }),
      record('t2', WSL, 'aaaaaaaa-1', { capturedAt: 9 }),
      record('t3', WIN, 'bbbbbbbb-2', { connectionId: 'ssh-1' })
    ])
    expect(candidates.map((c) => c.tabId)).toEqual(['t2'])
    expect(skipped.map((s) => [s.candidate.tabId, s.reason])).toEqual([
      ['t1', 'duplicate-session'],
      ['t3', 'ssh-remote']
    ])
  })

  it('limits a WSL return to that distro', () => {
    const { candidates } = select(
      [record('t1', WSL, 'aaaaaaaa-1'), record('t3', WIN, 'bbbbbbbb-2')],
      'wsl-reconnect'
    )
    expect(candidates.map((c) => c.tabId)).toEqual(['t1'])
  })
})

function harness(records: SleepingAgentSessionRecord[], live: string[] = []) {
  const pending = new Map(records.map((r) => [r.paneKey, r]))
  const liveIds = new Set(live)
  const woken: string[] = []
  const reports: { state: string; outcomes: Record<string, string> }[] = []
  let maxConcurrent = 0
  let active = 0
  let scanAvailable = true
  const deps: OpenAgentTabRestoreDeps = {
    now: () => new Date(0),
    newEpoch: () => 'epoch-1',
    select: () => select([...pending.values()]),
    scanProcesses: async (requests) =>
      requests.map((r): AgentSessionProcessScan =>
        scanAvailable
          ? {
              host: r.host,
              status: 'ok',
              liveSessionIds: r.sessionIds.filter((id) => liveIds.has(id))
            }
          : { host: r.host, status: 'unavailable' }
      ),
    paneRunsAgent: async () => false,
    recordPending: (c) => pending.get(c.paneKey) === c.record,
    wake: (c) => {
      woken.push(c.sessionId)
    },
    waitForStart: async (c) => {
      active += 1
      maxConcurrent = Math.max(maxConcurrent, active)
      await Promise.resolve()
      pending.delete(c.paneKey)
      liveIds.add(c.sessionId)
      active -= 1
      return 'started'
    },
    report: (run) =>
      reports.push({
        state: run.state,
        outcomes: Object.fromEntries(run.sessions.map((s) => [s.sessionId, s.outcome]))
      }),
    sleep: async () => {}
  }
  return {
    deps,
    woken,
    reports,
    maxConcurrent: () => maxConcurrent,
    setScanAvailable: (v: boolean) => (scanAvailable = v)
  }
}

describe('runOpenAgentTabRestore', () => {
  beforeEach(() => resetOpenAgentTabRestoreInFlightForTests())

  it('starts sleeping sessions, skips ones already in the process table, and reports running then complete', async () => {
    const h = harness(
      [
        record('t1', WSL, 'aaaaaaaa-1'),
        record('t2', WSL, 'bbbbbbbb-2', { paneKey: 't2:leaf-1' }),
        record('t3', WIN, 'cccccccc-3')
      ],
      ['bbbbbbbb-2']
    )
    const run = await runOpenAgentTabRestore('app-start', h.deps)
    expect(h.woken.sort()).toEqual(['aaaaaaaa-1', 'cccccccc-3'])
    expect(h.maxConcurrent()).toBeLessThanOrEqual(2)
    expect(Object.fromEntries(run.sessions.map((s) => [s.sessionId, s.outcome]))).toEqual({
      'aaaaaaaa-1': 'resumed',
      'bbbbbbbb-2': 'already-running',
      'cccccccc-3': 'resumed'
    })
    expect(h.reports[0]?.state).toBe('running')
    expect(h.reports.at(-1)?.state).toBe('complete')
    expect(run.completedAt).toBeDefined()
  })

  it('is idempotent: a second trigger starts nothing that the first started', async () => {
    const h = harness([record('t1', WSL, 'aaaaaaaa-1')])
    await runOpenAgentTabRestore('app-start', h.deps)
    const second = await runOpenAgentTabRestore('wsl-reconnect', h.deps, 'Ubuntu')
    expect(h.woken).toEqual(['aaaaaaaa-1'])
    expect(second.sessions).toEqual([])
  })

  it('never starts a session whose host cannot be checked', async () => {
    const h = harness([record('t1', WSL, 'aaaaaaaa-1')])
    h.setScanAvailable(false)
    const run = await runOpenAgentTabRestore('app-start', h.deps)
    expect(h.woken).toEqual([])
    expect(run.sessions.map((s) => [s.outcome, s.reason])).toEqual([
      ['skipped', 'live-check-failed']
    ])
  })

  it('reports a start that never shows up in the process table as failed', async () => {
    const h = harness([record('t1', WSL, 'aaaaaaaa-1')])
    h.deps.waitForStart = async () => 'timeout'
    const run = await runOpenAgentTabRestore('app-start', h.deps)
    expect(run.sessions.map((s) => [s.outcome, s.reason])).toEqual([['failed', 'start-timeout']])
  })
})
