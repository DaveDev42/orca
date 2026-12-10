import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { runtimeEnvironmentIdUnlessTwin } from '@/lib/workspace/ownership/resolve-owner'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { parseWslUncPath } from '../../../../../../shared/file-access/wsl-paths'
import { parsePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { OpenAgentTabRestoreTrigger } from '../../../../../../shared/agent-session/lifecycle/resume/open-agent-tab-restore-status'
import { sleepingRecordNamesAnotherExecutionHost } from '../sleeping-record-execution-host-scope'
import { requestSleepingAgentWakeOnMount } from '../sleeping-agent-wake-requests'
import {
  createBackgroundSleepingAgentWakeDispatcher,
  wakeSleepingAgentsForWorktreeInBackground
} from '../wake-sleeping-agents-in-background'
import { hasHibernatedAgentWakeOwnerForTab } from '../hibernated-agent-wake-owners'
import {
  selectOpenAgentTabRestoreCandidates,
  type OpenAgentTabRestoreCandidate,
  type OpenAgentTabRestoreHost
} from './open-agent-tab-restore-selection'
import {
  runOpenAgentTabRestore,
  type OpenAgentTabRestoreDeps
} from './open-agent-tab-restore-runner'

/** Visible panes restore themselves first; this run takes only what they leave. */
const LAUNCH_SETTLE_MS = 8_000
const WSL_RETURN_SETTLE_MS = 5_000
const START_TIMEOUT_MS = 60_000
const START_POLL_MS = 500

type AppState = ReturnType<typeof useAppStore.getState>

export function isOpenAgentTabRestoreEnabled(state: Pick<AppState, 'settings'>): boolean {
  return state.settings?.resumeOpenAgentTabsOnLaunch !== false
}

function hostOfRecord(
  state: AppState,
  record: SleepingAgentSessionRecord
): OpenAgentTabRestoreHost {
  if (record.connectionId) {
    return { excluded: 'ssh-remote' }
  }
  if (runtimeEnvironmentIdUnlessTwin(state, record.worktreeId)) {
    return { excluded: 'remote-runtime' }
  }
  if (sleepingRecordNamesAnotherExecutionHost(record, state)) {
    return { excluded: 'other-host' }
  }
  const path =
    findWorktreeById(state, record.worktreeId)?.path ??
    record.worktreeId.split('::').slice(1).join('::')
  const distro = getRendererAppPlatform() === 'win32' ? parseWslUncPath(path)?.distro : undefined
  return { host: distro ? `wsl:${distro}` : 'local' }
}

function currentRecord(candidate: OpenAgentTabRestoreCandidate) {
  return useAppStore.getState().sleepingAgentSessionsByPaneKey[candidate.paneKey]
}

function paneHasLiveAgentStatus(candidate: OpenAgentTabRestoreCandidate): boolean {
  const entry = useAppStore.getState().agentStatusByPaneKey.get(candidate.paneKey)
  return (
    entry?.agentType === candidate.agent &&
    entry.providerSession?.id === candidate.sessionId &&
    entry.state !== 'done'
  )
}

async function paneRunsAgent(candidate: OpenAgentTabRestoreCandidate): Promise<boolean> {
  if (paneHasLiveAgentStatus(candidate)) {
    return true
  }
  const state = useAppStore.getState()
  const pane = parsePaneKey(candidate.paneKey)
  const ptyId = pane
    ? state.terminalLayoutsByTabId[pane.tabId]?.ptyIdsByLeafId?.[pane.leafId]
    : undefined
  if (!ptyId || (await window.api.pty.hasPty(ptyId).catch(() => null)) !== true) {
    return false
  }
  // A live PTY is the agent unless the pane is known to sit at its shell prompt.
  return state.paneForegroundAgentByPaneKey[candidate.paneKey]?.shellForeground !== true
}

function wake(candidate: OpenAgentTabRestoreCandidate, trigger: OpenAgentTabRestoreTrigger): void {
  if (trigger === 'wsl-reconnect' && hasHibernatedAgentWakeOwnerForTab(candidate.tabId)) {
    // A mounted tab whose distro died keeps its exited pane: remount it so the pane cold-restores.
    requestSleepingAgentWakeOnMount(candidate.worktreeId, [candidate.tabId], candidate.paneKey)
    useAppStore.getState().remountTerminalTabForRecovery(candidate.tabId)
    return
  }
  // Mounts the tab hidden with a wake request: no navigation, no focus change.
  wakeSleepingAgentsForWorktreeInBackground(candidate.worktreeId, candidate.paneKey)
}

function waitForStart(candidate: OpenAgentTabRestoreCandidate): Promise<'started' | 'timeout'> {
  return new Promise((resolve) => {
    const deadline = Date.now() + START_TIMEOUT_MS
    const check = (): void => {
      // A start consumes the record (a running agent later writes a fresh checkpoint).
      if (currentRecord(candidate) !== candidate.record || paneHasLiveAgentStatus(candidate)) {
        resolve('started')
      } else if (Date.now() >= deadline) {
        resolve('timeout')
      } else {
        setTimeout(check, START_POLL_MS)
      }
    }
    check()
  })
}

function productionDeps(
  trigger: OpenAgentTabRestoreTrigger,
  distro: string | undefined
): OpenAgentTabRestoreDeps | null {
  const api = window.api.agentRestore
  if (!api) {
    return null
  }
  return {
    now: () => new Date(),
    newEpoch: () => createNonSecureContextUuid(),
    select: () => {
      const state = useAppStore.getState()
      return selectOpenAgentTabRestoreCandidates({
        records: state.sleepingAgentSessionsByPaneKey,
        openTabIdsByWorktree: state.tabsByWorktree,
        hostOf: (record) => hostOfRecord(state, record),
        trigger,
        ...(distro ? { distro } : {})
      })
    },
    scanProcesses: (requests) =>
      requests.length === 0 ? Promise.resolve([]) : api.liveSessionIds(requests),
    paneRunsAgent,
    recordPending: (candidate) => currentRecord(candidate) === candidate.record,
    wake,
    waitForStart,
    report: (run) => void api.report(run).catch(() => {}),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  }
}

let chain: Promise<unknown> = Promise.resolve()

/** Runs one at a time, so a WSL return during a launch run waits for it. */
function enqueue(trigger: OpenAgentTabRestoreTrigger, distro?: string): void {
  chain = chain.then(async () => {
    if (!isOpenAgentTabRestoreEnabled(useAppStore.getState())) {
      return
    }
    const deps = productionDeps(trigger, distro)
    if (deps) {
      await runOpenAgentTabRestore(trigger, deps, distro).catch((error: unknown) => {
        console.warn('[agent-restore] run failed', error)
      })
    }
  })
}

/** Launch: once, after the workspace session and settings load. WSL: each time a lost distro returns. */
export function installOpenAgentTabRestore(): () => void {
  const api = window.api.agentRestore
  if (!api) {
    return () => {}
  }
  let launchTimer: ReturnType<typeof setTimeout> | null = null
  let launched = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const maybeLaunch = (): void => {
    const state = useAppStore.getState()
    if (launched || !state.workspaceSessionReady || state.settings === null) {
      return
    }
    launched = true
    unsubscribe()
    void api.setEnabled(isOpenAgentTabRestoreEnabled(state)).catch(() => {})
    launchTimer = setTimeout(() => enqueue('app-start'), LAUNCH_SETTLE_MS)
  }
  const unsubscribe = subscribeAppStoreKeys(['workspaceSessionReady', 'settings'], maybeLaunch)
  maybeLaunch()
  const offWsl = api.onWslDistroReturned((distro) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      enqueue('wsl-reconnect', distro)
    }, WSL_RETURN_SETTLE_MS)
    timers.add(timer)
  })
  return () => {
    unsubscribe()
    offWsl()
    if (launchTimer) {
      clearTimeout(launchTimer)
    }
    for (const timer of timers) {
      clearTimeout(timer)
    }
  }
}

/**
 * The app's background wake dispatcher, whose dispose also stops the open-tab restore. Only the
 * desktop restores its own agent tabs; a paired web client's host does that for it.
 */
export function createAgentWakeDispatcherWithRestore(
  pairedWebClient: boolean
): ReturnType<typeof createBackgroundSleepingAgentWakeDispatcher> {
  const dispatcher = createBackgroundSleepingAgentWakeDispatcher()
  const stopRestore = pairedWebClient ? null : installOpenAgentTabRestore()
  return {
    ...dispatcher,
    dispose: () => {
      stopRestore?.()
      dispatcher.dispose()
    }
  }
}
