// Which hosts a name or pattern means for session events: this computer, and only those saved
// servers a person switched on.
import { matchesPattern } from '../../agent-conversations/events/agent-event-filter'
import { isLocalEnvironmentSelector } from '../../cli/local-environment-selector'
import { LOCAL_EXECUTION_HOST_ID, parseExecutionHostId } from '../../execution-host/execution-host'
import { ambiguousEnvironments, findEnvironmentByName } from '../host-catalog/environment-names'
import type { KnownRuntimeEnvironment } from '../host-catalog/runtime-environments'
import { listEnvironments } from './runtime-environment-store'
import { readSessionEventHosts, sendsSessionEvents } from './session-event-hosts'

export type SavedEventServers = {
  environments: readonly KnownRuntimeEnvironment[]
  /** A person switched this server's session events on. */
  sends: (environment: KnownRuntimeEnvironment) => boolean
}

export async function readSavedEventServers(userDataPath: string): Promise<SavedEventServers> {
  const [environments, on] = await Promise.all([
    listEnvironments(userDataPath),
    readSessionEventHosts(userDataPath)
  ])
  return { environments, sends: (environment) => sendsSessionEvents(on, environment) }
}

export type SessionEventHostProblem = 'off' | 'unknown' | 'ambiguous' | 'none-on'

export type NamedSessionEventHosts =
  /** A null host is this computer. */
  | { hosts: (KnownRuntimeEnvironment | null)[] }
  | { problem: SessionEventHostProblem; error: string }

export function sessionEventHostsNamed(
  name: string,
  { environments, sends }: SavedEventServers
): NamedSessionEventHosts {
  const local: boolean = isLocalEnvironmentSelector(name)
  if (local) {
    return { hosts: [null] }
  }
  const parsed = parseExecutionHostId(name)
  const found = findEnvironmentByName(
    environments,
    parsed?.kind === 'runtime' ? parsed.environmentId : name
  )
  const known = environments.find(({ id }) => id === found?.id)
  if (known) {
    return sends(known)
      ? { hosts: [known] }
      : {
          problem: 'off',
          error: `Session events from "${known.name}" are off on this computer, so nothing connected to it. A person can turn them on in Settings → Remote Orca Servers.`
        }
  }
  if (name.includes('*')) {
    const hosts = [
      ...(matchesPattern(name, LOCAL_EXECUTION_HOST_ID) ? [null] : []),
      ...environments.filter((server) => sends(server) && matchesPattern(name, server.name))
    ]
    return hosts.length > 0
      ? { hosts }
      : {
          problem: 'none-on',
          error: `No saved server with session events on matches "${name}".`
        }
  }
  const same = ambiguousEnvironments(environments, name)
  return same.length > 0
    ? {
        problem: 'ambiguous',
        error: `More than one saved server is named "${name}". Use an ID: ${same.map(({ id }) => id).join(', ')}.`
      }
    : {
        problem: 'unknown',
        error: `No saved server is named "${name}". Use local for this machine, or a name or ID from \`orca environment list\`.`
      }
}
