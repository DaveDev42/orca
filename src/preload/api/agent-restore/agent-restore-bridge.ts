import { ipcRenderer } from 'electron'
import type { AgentRestoreApi } from './agent-restore-api'

export const agentRestoreApi: AgentRestoreApi = {
  report: (run) => ipcRenderer.invoke('agentRestore:report', run),
  setEnabled: (enabled) => ipcRenderer.invoke('agentRestore:setEnabled', enabled),
  liveSessionIds: (requests) => ipcRenderer.invoke('agentRestore:liveSessionIds', requests),
  onWslDistroReturned: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, distro: string): void => callback(distro)
    ipcRenderer.on('agentRestore:wslDistroReturned', listener)
    return () => ipcRenderer.removeListener('agentRestore:wslDistroReturned', listener)
  }
}
