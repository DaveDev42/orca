import { ipcMain } from 'electron'
import * as z from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { SessionEventServer } from '#shared/remote-runtime/host-store/session-event-server'
import { listEnvironments } from '#shared/remote-runtime/host-store/runtime-environment-store'
import {
  readSessionEventHosts,
  sendsSessionEvents
} from '#shared/remote-runtime/host-store/session-event-hosts'
import { setSessionEventHost } from './session-event-host-switch'

const SetSessionEvents = lazyZodSchema(() =>
  z.object({ environmentId: z.string().min(1).max(256), on: z.boolean() })
)

/** Only this window's Settings turns a server on: no RPC method, CLI command or agent reaches here. */
export function registerSessionEventServerHandlers(getUserDataPath: () => string): void {
  ipcMain.handle('runtimeEnvironments:listSessionEventServers', () => servers(getUserDataPath()))
  ipcMain.handle('runtimeEnvironments:setSessionEvents', async (_event, input: unknown) => {
    const { environmentId, on } = SetSessionEvents.parse(input)
    const userDataPath = getUserDataPath()
    setSessionEventHost(userDataPath, await listEnvironments(userDataPath), environmentId, on)
    return servers(userDataPath)
  })
}

async function servers(userDataPath: string): Promise<SessionEventServer[]> {
  const hosts = readSessionEventHosts(userDataPath)
  return (await listEnvironments(userDataPath)).map((environment) => ({
    environmentId: environment.id,
    name: environment.name,
    on: sendsSessionEvents(hosts, environment)
  }))
}
