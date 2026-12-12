import { describe, expect, it } from 'vitest'
import {
  registerServerPortForwardStateAccessor,
  workspaceRunsOnServer
} from './server-port-forward-support'

describe('workspaceRunsOnServer with twin rows', () => {
  it('decides by the named host when the same worktree id is on this app and a paired server', () => {
    const repoId = 'repo-1'
    const worktreeId = `${repoId}::/work/app`
    registerServerPortForwardStateAccessor(
      () =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
        ({
          settings: null,
          runtimeEnvironments: [{ id: 'env-1' }],
          repos: [
            { id: repoId, executionHostId: 'local' },
            { id: repoId, executionHostId: 'runtime:env-1' }
          ],
          worktreesByRepo: {
            [repoId]: [
              { id: worktreeId, repoId, hostId: 'local' },
              {
                id: worktreeId,
                repoId,
                hostId: 'runtime:env-1',
                runtimeOwnerEnvironmentId: 'env-1'
              }
            ]
          },
          activeWorktreeId: null,
          activeWorkspaceExecutionHostId: null
        }) as never
    )
    expect(workspaceRunsOnServer('env-1', worktreeId, 'runtime:env-1')).toBe(true)
    expect(workspaceRunsOnServer('env-1', worktreeId)).toBe(false)
  })
})
