import { describe, expect, it } from 'vitest'
import { toRemoteRuntimePtyId } from '../../../../shared/remote-runtime/remote-runtime-pty-id'
import {
  snapshotKillAllTerminalSurfaceIds,
  type KillAllTerminalSurfaceState
} from './kill-all-terminal-surfaces'

const LOCAL_WORKTREE = 'local-repo::/Users/me/app'
const MIRRORED_WORKTREE = 'paired-repo::/home/me/app'

function state(overrides: Partial<KillAllTerminalSurfaceState> = {}): KillAllTerminalSurfaceState {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the snapshot reads only the tab, pty, repo and worktree fields set here.
  return {
    activeWorktreeId: LOCAL_WORKTREE,
    runtimeEnvironments: [{ id: 'paired-desktop' }],
    runtimeEnvironmentCatalogHydrated: true,
    repos: [
      { id: 'local-repo', path: '/Users/me/app', connectionId: null, executionHostId: 'local' },
      {
        id: 'paired-repo',
        path: '/home/me/app',
        connectionId: null,
        executionHostId: 'runtime:paired-desktop'
      }
    ],
    worktreesByRepo: {
      'local-repo': [{ id: LOCAL_WORKTREE, repoId: 'local-repo', hostId: 'local' }],
      'paired-repo': [
        { id: MIRRORED_WORKTREE, repoId: 'paired-repo', hostId: 'runtime:paired-desktop' }
      ]
    },
    tabsByWorktree: {},
    unifiedTabsByWorktree: {},
    ptyIdsByTabId: {},
    terminalLayoutsByTabId: {},
    lastKnownRelayPtyIdByTabId: {},
    deferredSshSessionIdsByTabId: {},
    pendingReconnectPtyIdByTabId: {},
    ...overrides
  } as unknown as KillAllTerminalSurfaceState
}

describe('snapshotKillAllTerminalSurfaceIds', () => {
  it('skips a terminal tab whose PTY runs on a paired desktop', () => {
    const snapshot = snapshotKillAllTerminalSurfaceIds(
      state({
        tabsByWorktree: {
          [LOCAL_WORKTREE]: [{ id: 'local-tab', ptyId: 'pty-1' }],
          [MIRRORED_WORKTREE]: [
            { id: 'mirrored-tab', ptyId: toRemoteRuntimePtyId('pty-9', 'paired-desktop') }
          ]
        } as unknown as KillAllTerminalSurfaceState['tabsByWorktree']
      })
    )

    expect(snapshot).toEqual(['local-tab'])
  })

  it('skips a unified terminal tab hosted by a paired desktop', () => {
    const snapshot = snapshotKillAllTerminalSurfaceIds(
      state({
        unifiedTabsByWorktree: {
          [LOCAL_WORKTREE]: [
            {
              id: 'u-local',
              entityId: 'local-terminal',
              contentType: 'terminal',
              executionHostId: 'local'
            }
          ],
          [MIRRORED_WORKTREE]: [
            {
              id: 'u-mirrored',
              entityId: 'mirrored-terminal',
              contentType: 'terminal',
              executionHostId: 'runtime:paired-desktop'
            }
          ]
        } as unknown as KillAllTerminalSurfaceState['unifiedTabsByWorktree']
      })
    )

    expect(snapshot).toEqual(['local-terminal'])
  })
})
