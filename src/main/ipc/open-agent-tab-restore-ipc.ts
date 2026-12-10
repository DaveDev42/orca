import { BrowserWindow, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { scanAgentSessionProcesses } from '../agent-restore/agent-session-process-scan'
import { getOpenAgentTabRestoreStatusStore } from '../agent-restore/open-agent-tab-restore-status-store'
import { setWslHostReturnBroadcaster } from '../agent-restore/wsl-host-return-notifier'

export const AGENT_RESTORE_WSL_DISTRO_RETURNED_CHANNEL = 'agentRestore:wslDistroReturned'
const MAX_HOSTS = 16
const MAX_IDS = 500

function readScanRequests(value: unknown): { host: string; sessionIds: string[] }[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.slice(0, MAX_HOSTS).flatMap((raw) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const host = typeof entry.host === 'string' ? entry.host : ''
    const ids = Array.isArray(entry.sessionIds)
      ? entry.sessionIds.filter((id): id is string => typeof id === 'string').slice(0, MAX_IDS)
      : []
    return host === 'local' || /^wsl:[^\s/\\]+$/.test(host) ? [{ host, sessionIds: ids }] : []
  })
}

export function registerOpenAgentTabRestoreHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('agentRestore:report', (_event, run: unknown) =>
    getOpenAgentTabRestoreStatusStore().report(run)
  )
  ipc.handle('agentRestore:setEnabled', (_event, enabled: unknown) => {
    getOpenAgentTabRestoreStatusStore().setEnabled(enabled !== false)
  })
  ipc.handle('agentRestore:liveSessionIds', (_event, requests: unknown) =>
    scanAgentSessionProcesses(readScanRequests(requests))
  )
  setWslHostReturnBroadcaster((distro) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        try {
          window.webContents.send(AGENT_RESTORE_WSL_DISTRO_RETURNED_CHANNEL, distro)
        } catch {
          // A renderer can disappear between isDestroyed() and send().
        }
      }
    }
  })
}
