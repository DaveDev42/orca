/** Which saved servers this computer takes session events from; desktop-only, so web clients leave it
 *  undefined. */
import { ipcRenderer } from 'electron'
import type { SessionEventServer } from '#shared/remote-runtime/host-store/session-event-server'

export type SessionEventServersPreloadApi = {
  list: () => Promise<SessionEventServer[]>
  set: (args: { environmentId: string; on: boolean }) => Promise<SessionEventServer[]>
}

export const sessionEventServersApi: SessionEventServersPreloadApi = {
  list: () => ipcRenderer.invoke('runtimeEnvironments:listSessionEventServers'),
  set: (args) => ipcRenderer.invoke('runtimeEnvironments:setSessionEvents', args)
}
