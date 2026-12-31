import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '#shared/execution-host/execution-host'
import { splitFilterValues } from '#shared/agent-conversations/events/agent-event-filter'
import {
  readSavedEventServers,
  sessionEventHostsNamed,
  type SavedEventServers
} from '#shared/remote-runtime/host-store/session-event-host-names'
import type { HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { isLocalEnvironmentSelector } from '../hosts/local-environment-selector'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { getDefaultUserDataPath } from '../runtime/profile/metadata'

/** One host to read session events from. */
export type AgentEventHost = {
  /** The saved server's ID; null is this computer. */
  environmentId: string | null
  /** As `agent list` names hosts. */
  id: string
  name: string
  /** Called again after each failure: a client keeps the address it first resolved, and a host can
   *  come back on another one. */
  connect: () => Pick<RuntimeClient, 'call'>
  /** Asked before each connection, so turning a server off also ends a running watch of it. */
  allowed: () => Promise<boolean>
}

/** A null pairing code and selector keep an ambient ORCA_ENVIRONMENT out of `local`. */
export function eventHostClient(environmentId: string | null): RuntimeClient {
  return new RuntimeClient(undefined, undefined, null, environmentId)
}

const LOCAL_HOST: AgentEventHost = {
  environmentId: null,
  id: LOCAL_EXECUTION_HOST_ID,
  name: 'local',
  connect: () => eventHostClient(null),
  allowed: async () => true
}

/** The hosts a command names, or those of the cursor it continues, or this computer. Connects to
 *  none, and names a server only when a person turned its session events on. */
export async function agentEventHosts(
  { flags, client }: Pick<HandlerContext, 'flags' | 'client'>,
  cursorHosts: readonly string[] = [],
  readSaved: () => Promise<SavedEventServers> = () =>
    readSavedEventServers(getDefaultUserDataPath())
): Promise<AgentEventHost[]> {
  const list = getOptionalStringFlag(flags, 'hosts')
  if (list !== undefined && (flags.has('environment') || flags.has('pairing-code'))) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --hosts or --environment, not both. --hosts can name the same server.'
    )
  }
  if (list === undefined && client.isRemote && client.environmentSelector === null) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Session events come only from this computer and saved servers, not from a pairing code.'
    )
  }
  const names =
    list !== undefined
      ? splitFilterValues(list)
      : client.environmentSelector !== null
        ? [client.environmentSelector]
        : cursorHosts.length > 0
          ? cursorHosts
          : [LOCAL_EXECUTION_HOST_ID]
  if (names.length === 0) {
    throw new RuntimeClientError('invalid_argument', '--hosts needs at least one host.')
  }
  const saved = names.every((name) => isLocalEnvironmentSelector(name))
    ? { environments: [], sends: () => false }
    : await readSaved()
  const hosts = new Map<string, AgentEventHost>()
  for (const name of names) {
    for (const host of hostsNamed(name, saved, readSaved)) {
      hosts.set(host.id, host)
    }
  }
  return [...hosts.values()]
}

function hostsNamed(
  name: string,
  saved: SavedEventServers,
  readSaved: () => Promise<SavedEventServers>
): AgentEventHost[] {
  const named = sessionEventHostsNamed(name, saved)
  if ('problem' in named) {
    throw new RuntimeClientError(
      named.problem === 'off' ? 'session_events_off' : 'invalid_argument',
      named.error
    )
  }
  return named.hosts.map((server) => {
    if (!server) {
      return LOCAL_HOST
    }
    const { id } = server
    return {
      environmentId: id,
      id: toRuntimeExecutionHostId(id),
      name: server.name,
      connect: () => eventHostClient(id),
      allowed: async () => {
        const now = await readSaved()
        return now.environments.some((entry) => entry.id === id && now.sends(entry))
      }
    }
  })
}
