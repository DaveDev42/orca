import type { OpenAgentTabRestoreRun } from '../../../shared/agent-session/lifecycle/resume/open-agent-tab-restore-status'

export type AgentSessionProcessScan =
  | { host: string; status: 'ok'; liveSessionIds: string[] }
  | { host: string; status: 'unavailable' }

export type AgentRestoreApi = {
  /** Publish a restore run's state for `orca status` and daemon.log. */
  report: (run: OpenAgentTabRestoreRun) => Promise<boolean>
  setEnabled: (enabled: boolean) => Promise<void>
  /** Which session ids appear in a process command line on each host (`local`, `wsl:<distro>`). */
  liveSessionIds: (
    requests: readonly { host: string; sessionIds: readonly string[] }[]
  ) => Promise<AgentSessionProcessScan[]>
  /** A WSL distro whose panes were lost runs again. */
  onWslDistroReturned: (callback: (distro: string) => void) => () => void
}
