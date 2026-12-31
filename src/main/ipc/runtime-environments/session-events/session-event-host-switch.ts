import type { KnownRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import {
  readSessionEventHosts,
  sendsSessionEvents,
  sessionEventHostKey,
  sessionEventHostsFile
} from '#shared/remote-runtime/host-store/session-event-hosts'
import { writeFileAtomically } from '../../../filesystem/atomic-file-publication'

/** Saves one server's switch, and drops removed servers and ones paired with another computer since. */
export function setSessionEventHost(
  userDataPath: string,
  environments: readonly KnownRuntimeEnvironment[],
  environmentId: string,
  on: boolean
): void {
  const saved = readSessionEventHosts(userDataPath)
  const servers = Object.fromEntries(
    environments
      .filter((environment) =>
        environment.id === environmentId ? on : sendsSessionEvents(saved, environment)
      )
      .map((environment) => [environment.id, sessionEventHostKey(environment)])
  )
  writeFileAtomically(
    sessionEventHostsFile(userDataPath),
    `${JSON.stringify({ version: 1, servers }, null, 2)}\n`,
    { mode: 0o600 }
  )
}
