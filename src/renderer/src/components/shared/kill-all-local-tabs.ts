import type { AppState } from '@/store/types'
import { resolveTerminalCloseRoute } from '@/lib/workspace/ownership/terminal-close-route'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { ownWorkspaceEntries } from '@/lib/workspace/ownership/own-workspace-entries'
import type { KillAllTerminalSurfaceState } from './kill-all-terminal-surfaces'

/**
 * Each own worktree's terminal tabs and unified tabs, less the terminals mirrored from a paired
 * desktop. Those close through the remote host, so Kill All leaves them alone and stays local.
 */
export function localKillAllTabs(state: KillAllTerminalSurfaceState): {
  tabs: KillAllTerminalSurfaceState['tabsByWorktree'][string][]
  unifiedTabs: KillAllTerminalSurfaceState['unifiedTabsByWorktree'][string][]
} {
  const isLocal = (worktreeId: string, terminalTabId: string): boolean => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route reads only tab, pty and host fields that this state type carries at runtime.
    const route = resolveTerminalCloseRoute(state as AppState, worktreeId, terminalTabId)
    return !isWebRuntimeSessionActive(route?.runtimeEnvironmentId)
  }
  return {
    tabs: ownWorkspaceEntries(state.tabsByWorktree).map(([worktreeId, tabs]) =>
      tabs.filter((tab) => isLocal(worktreeId, tab.id))
    ),
    unifiedTabs: ownWorkspaceEntries(state.unifiedTabsByWorktree).map(([worktreeId, tabs]) =>
      tabs.filter((tab) => tab.contentType !== 'terminal' || isLocal(worktreeId, tab.entityId))
    )
  }
}
