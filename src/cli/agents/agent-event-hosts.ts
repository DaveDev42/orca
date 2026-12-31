import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId
} from '#shared/execution-host/execution-host'
import {
  matchesPattern,
  splitFilterValues
} from '#shared/agent-conversations/events/agent-event-filter'
import type { KnownRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import { listEnvironments } from '#shared/remote-runtime/host-store/runtime-environment-store'
import {
  readSessionEventHosts,
  sendsSessionEvents
} from '#shared/remote-runtime/host-store/session-event-hosts'
import type { HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import {
  ambiguousEnvironments,
  findEnvironmentByName,
  LOCAL_HOST_LIST_NAME
} from '../hosts/host-selector-alternatives'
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

export type SavedEventServers = {
  environments: readonly KnownRuntimeEnvironment[]
  sends: (environment: KnownRuntimeEnvironment) => boolean
}

async function readSavedEventServers(): Promise<SavedEventServers> {
  const userDataPath = getDefaultUserDataPath()
  const environments = await listEnvironments(userDataPath)
  const on = readSessionEventHosts(userDataPath)
  return { environments, sends: (environment) => sendsSessionEvents(on, environment) }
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
  readSaved: () => Promise<SavedEventServers> = readSavedEventServers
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
  // A plain boolean: the guard would leave `name` typed as never below.
  const isLocal: boolean = isLocalEnvironmentSelector(name)
  if (isLocal) {
    return [LOCAL_HOST]
  }
  const { environments, sends } = saved
  const hostOf = ({ id, name: serverName }: KnownRuntimeEnvironment): AgentEventHost => ({
    environmentId: id,
    id: toRuntimeExecutionHostId(id),
    name: serverName,
    connect: () => eventHostClient(id),
    allowed: async () => {
      const now = await readSaved()
      return now.environments.some((server) => server.id === id && now.sends(server))
    }
  })
  const parsed = parseExecutionHostId(name)
  const environment = findEnvironmentByName(
    environments,
    parsed?.kind === 'runtime' ? parsed.environmentId : name
  )
  const known = environments.find(({ id }) => id === environment?.id)
  if (known) {
    if (!sends(known)) {
      throw new RuntimeClientError(
        'session_events_off',
        `Session events from "${known.name}" are off on this computer, so nothing connected to it. A person can turn them on in Settings → Remote Orca Servers.`
      )
    }
    return [hostOf(known)]
  }
  if (name.includes('*')) {
    const matched = [
      ...(matchesPattern(name, LOCAL_HOST.name) ? [LOCAL_HOST] : []),
      ...environments
        .filter((server) => sends(server) && matchesPattern(name, server.name))
        .map(hostOf)
    ]
    if (matched.length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        `No saved server with session events on matches "${name}".`
      )
    }
    return matched
  }
  const same = ambiguousEnvironments(environments, name)
  throw new RuntimeClientError(
    'invalid_argument',
    same.length > 0
      ? `More than one saved server is named "${name}". Use an ID: ${same.map(({ id }) => id).join(', ')}.`
      : `No saved server is named "${name}". Use local for ${LOCAL_HOST_LIST_NAME}, or a name or ID from \`orca environment list\`.`
  )
}
