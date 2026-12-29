import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import { listEnvironments } from '#shared/remote-runtime/host-store/runtime-environment-store'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import {
  ambiguousEnvironments,
  findEnvironmentByName,
  LOCAL_HOST_LIST_NAME,
  type EnvironmentSummary
} from '../hosts/host-selector-alternatives'
import { isLocalEnvironmentSelector } from '../hosts/local-environment-selector'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { isProcessRunning } from '../runtime/connection/runtime-pid-liveness'
import { getDefaultUserDataPath } from '../runtime/profile/metadata'
import { watchAgentHost, type AgentWatchEvent, type AgentWatchHost } from './agent-watch-host'

export const AGENT_WATCH_HANDLERS: Record<string, CommandHandler> = {
  'agent watch': async ({ flags, client, json }) => {
    if (!json) {
      throw new RuntimeClientError('invalid_argument', '`orca agent watch` needs --json.')
    }
    const names = getOptionalStringFlag(flags, 'hosts')
    if (names !== undefined && (flags.has('environment') || flags.has('pairing-code'))) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use either --hosts or --environment, not both. --hosts can name the same server.'
      )
    }
    const hosts =
      names === undefined
        ? [
            {
              id: client.environmentSelector,
              name: client.environmentSelector ?? (client.isRemote ? 'paired' : 'local'),
              connect: () =>
                client.environmentSelector === null ? client : clientFor(client.environmentSelector)
            }
          ]
        : resolveAgentWatchHosts(names, await listEnvironments(getDefaultUserDataPath()))
    await watchAgentHosts(
      hosts,
      writeStdoutLine,
      process.platform === 'win32' ? untilParentExits(process.ppid) : undefined
    )
  }
}

/** A null pairing code and selector keep an ambient ORCA_ENVIRONMENT out of `local`. */
function clientFor(environmentId: string | null): RuntimeClient {
  return new RuntimeClient(undefined, undefined, null, environmentId)
}

/** `--hosts` in the order given, each once. */
export function resolveAgentWatchHosts(
  names: string,
  environments: readonly EnvironmentSummary[],
  createClient: (environmentId: string | null) => ReturnType<AgentWatchHost['connect']> = clientFor
): AgentWatchHost[] {
  const hosts = new Map<string | null, AgentWatchHost>()
  for (const name of names.split(',').map((part) => part.trim())) {
    if (!name) {
      continue
    }
    // A plain boolean: the guard would leave `name` typed as never below.
    const isLocal: boolean = isLocalEnvironmentSelector(name)
    if (isLocal) {
      hosts.set(null, { id: null, name: 'local', connect: () => createClient(null) })
      continue
    }
    const environment = findEnvironmentByName(environments, name)
    if (!environment) {
      const same = ambiguousEnvironments(environments, name)
      throw new RuntimeClientError(
        'invalid_argument',
        same.length > 0
          ? `More than one saved server is named "${name}". Use an ID: ${same.map(({ id }) => id).join(', ')}.`
          : `No saved server is named "${name}". Use local for ${LOCAL_HOST_LIST_NAME}, or a name or ID from \`orca environment list\`.`
      )
    }
    hosts.set(environment.id, {
      id: environment.id,
      name: environment.name,
      connect: () => createClient(environment.id)
    })
  }
  if (hosts.size === 0) {
    throw new RuntimeClientError('invalid_argument', '--hosts needs at least one host.')
  }
  return [...hosts.values()]
}

/** Follows every host at once, so one that is off never delays another. Ends when the reader leaves
 *  or `untilOrphaned` settles. */
export async function watchAgentHosts(
  hosts: readonly AgentWatchHost[],
  writeLine: (line: string) => Promise<boolean>,
  untilOrphaned?: (signal: AbortSignal) => Promise<void>
): Promise<void> {
  const controller = new AbortController()
  const emit = async (event: AgentWatchEvent): Promise<void> => {
    if (!controller.signal.aborted && !(await writeLine(`${JSON.stringify(event)}\n`))) {
      controller.abort()
    }
  }
  void untilOrphaned?.(controller.signal).then(() => controller.abort())
  try {
    await Promise.all(hosts.map((host) => watchAgentHost(host, emit, controller.signal)))
  } finally {
    controller.abort()
  }
}

const PARENT_CHECK_MS = 5_000

/** Windows leaves this process running when the launcher that started it is ended, and a quiet watch
 *  writes nothing that would show its reader is gone. */
export function untilParentExits(
  parentPid: number,
  isAlive: (pid: number) => boolean = isProcessRunning
): (signal: AbortSignal) => Promise<void> {
  return async (signal) => {
    while (!signal.aborted && isAlive(parentPid)) {
      await delayUnlessAborted(PARENT_CHECK_MS, signal)
    }
  }
}

/** False once the reader closed the pipe. */
function writeStdoutLine(line: string): Promise<boolean> {
  const { stdout } = process
  return new Promise((resolve, reject) => {
    // Node emits 'error' after this callback, so the listener stays on for a failed write.
    const onError = (): void => {}
    stdout.once('error', onError)
    stdout.write(line, (error) => {
      if (!error) {
        stdout.off('error', onError)
        resolve(true)
      } else if (
        'code' in error &&
        (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED')
      ) {
        resolve(false)
      } else {
        reject(error)
      }
    })
  })
}
