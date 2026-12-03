import { randomUUID } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import {
  OPEN_AGENT_TAB_RESTORE_MAX_RUNS,
  OPEN_AGENT_TAB_RESTORE_STATUS_VERSION,
  openAgentTabRestoreLogLine,
  sanitizeOpenAgentTabRestoreRun,
  type OpenAgentTabRestoreRun,
  type OpenAgentTabRestoreStatus
} from '../../shared/agent-session/lifecycle/resume/open-agent-tab-restore-status'

type LogWriter = (line: string) => Promise<void>

/** The restore runs of this main-process lifetime, newest last. */
export class OpenAgentTabRestoreStatusStore {
  private readonly runs: OpenAgentTabRestoreRun[] = []
  private enabled = true

  constructor(
    private readonly writeLog: LogWriter,
    readonly bootId: string = randomUUID(),
    readonly appStartedAt: string = new Date().toISOString(),
    private readonly now: () => Date = () => new Date()
  ) {}

  /** A report replaces the run with its epoch; a state change logs one line. */
  report(value: unknown): boolean {
    const run = sanitizeOpenAgentTabRestoreRun(value)
    if (!run) {
      return false
    }
    const index = this.runs.findIndex((existing) => existing.epoch === run.epoch)
    const previous = index === -1 ? undefined : this.runs[index]
    // A late "running" report never reopens a finished run.
    if (previous?.state === 'complete' && run.state === 'running') {
      return false
    }
    if (index === -1) {
      this.runs.push(run)
      this.runs.splice(0, Math.max(0, this.runs.length - OPEN_AGENT_TAB_RESTORE_MAX_RUNS))
    } else {
      this.runs[index] = run
    }
    if (previous?.state !== run.state) {
      void this.writeLog(`${openAgentTabRestoreLogLine(run, this.bootId, this.now())}\n`).catch(
        () => {}
      )
    }
    return true
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
  }

  snapshot(): OpenAgentTabRestoreStatus {
    return {
      version: OPEN_AGENT_TAB_RESTORE_STATUS_VERSION,
      bootId: this.bootId,
      appStartedAt: this.appStartedAt,
      enabled: this.enabled,
      runs: this.runs.map((run) => ({ ...run, sessions: run.sessions.map((s) => ({ ...s })) }))
    }
  }
}

let store: OpenAgentTabRestoreStatusStore | null = null

export function getOpenAgentTabRestoreStatusStore(): OpenAgentTabRestoreStatusStore {
  store ??= new OpenAgentTabRestoreStatusStore(async (line) => {
    // Lazy: the logs path reads app paths, which tests and the CLI do not have.
    const { getDaemonLogFilePath } = await import('../observability/logs-directory')
    await appendFile(getDaemonLogFilePath(), line, 'utf8')
  })
  return store
}
