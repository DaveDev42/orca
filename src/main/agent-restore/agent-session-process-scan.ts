import { runProcess } from '@orca/process-host'
import { assertWslDistroAllowed } from '@orca/process-host/wsl-distro-allowlist'
import { buildWslExecArgs } from '../../shared/shell/wsl/wsl-login-shell-command'
import { resolveWslExecutablePath } from '../wsl/execution/wsl-executable-path'
import { resolveWslInteropSpawnCwd } from '../wsl/execution/wsl-interop-spawn-directory'
import { isWslDistroRunningForBackgroundWork } from '../wsl/discovery/wsl-background-distro-gate'
import { readWindowsProcessTableFresh } from '../windows/windows-process-table'

const SCAN_TIMEOUT_MS = 15_000
const SCAN_MAX_BYTES = 16 * 1024 * 1024

export type AgentSessionProcessScanRequest = {
  /** `local` or `wsl:<distro>`. */
  host: string
  sessionIds: readonly string[]
}

export type AgentSessionProcessScanResult =
  | { host: string; status: 'ok'; liveSessionIds: string[] }
  | { host: string; status: 'unavailable' }

export type ProcessCommandLineReader = (host: string) => Promise<string[] | null>

/** A session runs when its id appears in a command line on its own host (`--resume <id>`). */
export function liveSessionIdsIn(
  commandLines: readonly string[],
  sessionIds: readonly string[]
): string[] {
  return sessionIds.filter((id) => id.length >= 8 && commandLines.some((line) => line.includes(id)))
}

async function readWslCommandLines(distro: string): Promise<string[] | null> {
  // A stopped distro runs nothing; reading it would boot it (E9).
  if (!(await isWslDistroRunningForBackgroundWork(distro))) {
    return []
  }
  const program = resolveWslExecutablePath()
  const args = buildWslExecArgs(distro, ['ps', '-eo', 'args='])
  assertWslDistroAllowed(program, args)
  const result = await runProcess({
    program,
    args,
    env: { ...process.env, WSL_UTF8: '1' },
    cwd: resolveWslInteropSpawnCwd(),
    timeoutMs: SCAN_TIMEOUT_MS,
    maxOutputBytes: SCAN_MAX_BYTES
  })
  return result.timedOut || result.code !== 0 ? null : result.stdout.split('\n')
}

async function readLocalCommandLines(): Promise<string[] | null> {
  if (process.platform === 'win32') {
    const rows = await readWindowsProcessTableFresh()
    return Array.isArray(rows) ? rows.map((row) => row.command) : null
  }
  const result = await runProcess({
    program: 'ps',
    args: process.platform === 'darwin' ? ['-axo', 'command='] : ['-eo', 'args='],
    timeoutMs: SCAN_TIMEOUT_MS,
    maxOutputBytes: SCAN_MAX_BYTES
  })
  return result.timedOut || result.code !== 0 ? null : result.stdout.split('\n')
}

export const readHostCommandLines: ProcessCommandLineReader = async (host) => {
  try {
    if (host === 'local') {
      return await readLocalCommandLines()
    }
    if (host.startsWith('wsl:') && process.platform === 'win32') {
      return await readWslCommandLines(host.slice('wsl:'.length))
    }
    return null
  } catch {
    return null
  }
}

/** One process-table read per host; an unreadable host answers `unavailable`, never "not running". */
export async function scanAgentSessionProcesses(
  requests: readonly AgentSessionProcessScanRequest[],
  read: ProcessCommandLineReader = readHostCommandLines
): Promise<AgentSessionProcessScanResult[]> {
  return Promise.all(
    requests.map(async ({ host, sessionIds }): Promise<AgentSessionProcessScanResult> => {
      const lines = await read(host)
      return lines === null
        ? { host, status: 'unavailable' }
        : { host, status: 'ok', liveSessionIds: liveSessionIdsIn(lines, sessionIds) }
    })
  )
}
