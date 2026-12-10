import { describe, expect, it } from 'vitest'
import { OpenAgentTabRestoreStatusStore } from './open-agent-tab-restore-status-store'
import { WslHostReturnNotifier } from './wsl-host-return-notifier'
import { liveSessionIdsIn, scanAgentSessionProcesses } from './agent-session-process-scan'

const session = {
  paneKey: 't1:leaf-1',
  tabId: 't1',
  worktreeId: 'repo::C:/w',
  agent: 'claude',
  sessionId: '0123abcd-0000-4000-8000-000000000000',
  host: 'local',
  transcriptPath: 'C:/Users/x/.claude/projects/w/0123abcd.jsonl',
  outcome: 'resumed',
  at: '2026-12-04T00:00:01.000Z'
}

function run(state: 'running' | 'complete', extra: Record<string, unknown> = {}) {
  return {
    epoch: 'e1',
    trigger: 'app-start',
    state,
    startedAt: '2026-12-04T00:00:00.000Z',
    sessions: [session],
    ...extra
  }
}

describe('OpenAgentTabRestoreStatusStore', () => {
  it('serves the latest state per run and logs one short line per state change', async () => {
    const lines: string[] = []
    const store = new OpenAgentTabRestoreStatusStore(
      async (line) => void lines.push(line),
      'boot-1'
    )
    expect(store.report(run('running'))).toBe(true)
    expect(store.report(run('running'))).toBe(true)
    expect(store.report(run('complete', { completedAt: '2026-12-04T00:00:09.000Z' }))).toBe(true)
    // A stale "running" must not reopen a finished run.
    expect(store.report(run('running'))).toBe(false)
    await Promise.resolve()
    const status = store.snapshot()
    expect(status.runs).toHaveLength(1)
    expect(status.runs[0]?.state).toBe('complete')
    expect(status.runs[0]?.sessions[0]?.transcriptPath).toBe(session.transcriptPath)
    expect(lines).toHaveLength(2)
    const logged = JSON.parse(lines[1] ?? '{}')
    expect(logged).toMatchObject({
      event: 'agent-restore',
      bootId: 'boot-1',
      state: 'complete',
      counts: { resumed: 1 }
    })
    expect(logged.sessions[0]).toEqual({
      paneKey: 't1:leaf-1',
      sessionId: '0123abcd',
      host: 'local',
      outcome: 'resumed'
    })
    expect(lines[1]).not.toContain('transcript')
  })

  it('drops reports outside the contract', () => {
    const store = new OpenAgentTabRestoreStatusStore(async () => {})
    expect(store.report({ epoch: 'x' })).toBe(false)
    expect(store.report(run('running', { trigger: 'bogus' }))).toBe(false)
    store.report(run('running', { sessions: [{ ...session, outcome: 'exploded' }] }))
    expect(store.snapshot().runs[0]?.sessions).toEqual([])
  })
})

describe('WslHostReturnNotifier', () => {
  it('watches each distro once and tells renderers when it runs again', async () => {
    const timers: (() => void)[] = []
    const sent: string[] = []
    let running = false
    const notifier = new WslHostReturnNotifier({
      isRunning: async () => running,
      broadcast: (distro) => sent.push(distro),
      setTimer: (callback) => timers.push(callback),
      now: () => 0
    })
    notifier.noteHostLoss('Ubuntu')
    notifier.noteHostLoss('ubuntu')
    expect(timers).toHaveLength(1)
    const tick = async () => {
      timers.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await tick()
    expect(sent).toEqual([])
    running = true
    await tick()
    expect(sent).toEqual(['Ubuntu'])
    notifier.noteHostLoss('Ubuntu')
    expect(timers).toHaveLength(1)
  })
})

describe('agent session process scan', () => {
  it('matches ids inside command lines and keeps an unreadable host distinct from "none running"', async () => {
    expect(
      liveSessionIdsIn(
        ['node /usr/bin/claude --resume 0123abcd-0000-4000-8000-000000000000'],
        ['0123abcd-0000-4000-8000-000000000000', 'ffffffff-0000-4000-8000-000000000000']
      )
    ).toEqual(['0123abcd-0000-4000-8000-000000000000'])
    const results = await scanAgentSessionProcesses(
      [
        { host: 'local', sessionIds: ['0123abcd-0000-4000-8000-000000000000'] },
        { host: 'wsl:Ubuntu', sessionIds: ['0123abcd-0000-4000-8000-000000000000'] }
      ],
      async (host) => (host === 'local' ? [] : null)
    )
    expect(results).toEqual([
      { host: 'local', status: 'ok', liveSessionIds: [] },
      { host: 'wsl:Ubuntu', status: 'unavailable' }
    ])
  })
})
