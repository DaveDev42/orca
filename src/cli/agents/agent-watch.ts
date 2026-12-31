import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import type { AgentEventPosition } from '#shared/agent-conversations/events/agent-event-contracts'
import { agentEventHostKey } from '#shared/agent-conversations/events/agent-event-cursor'
import { errorMessage } from '#shared/errors/error-message'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalPositiveIntegerValueFlag } from '../orchestration/numeric-flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { isProcessRunning } from '../runtime/connection/runtime-pid-liveness'
import type { AgentEventHost } from './agent-event-hosts'
import { endLine, formatAgentEventLine, hostLine, type AgentEventLine } from './agent-event-lines'
import { writeEventLine } from './agent-event-output'
import { agentEventRequest, type AgentEventRequest } from './agent-event-request'
import { watchAgentHost } from './agent-watch-host'

const WATCH_MAX_SECONDS = 7 * 24 * 60 * 60

export const AGENT_WATCH_HANDLERS: Record<string, CommandHandler> = {
  'agent watch': async (context) => {
    const { flags, json } = context
    const seconds = getOptionalPositiveIntegerValueFlag(flags, 'timeout')
    if (seconds !== undefined && seconds > WATCH_MAX_SECONDS) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--timeout can be at most ${WATCH_MAX_SECONDS} seconds.`
      )
    }
    const request = await agentEventRequest(context)
    const stop = new AbortController()
    const onSignal = (): void => stop.abort()
    process.on('SIGINT', onSignal)
    process.on('SIGTERM', onSignal)
    try {
      process.exitCode = await watchAgentHosts(request, {
        write: (line) => writeEventLine(json ? JSON.stringify(line) : formatAgentEventLine(line)),
        stopped: stop.signal,
        ...(seconds === undefined ? {} : { timeoutMs: seconds * 1000 }),
        ...(process.platform === 'win32' ? { untilOrphaned: untilParentExits(process.ppid) } : {})
      })
    } finally {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
    }
  }
}

export type AgentWatchRun = {
  /** False once the reader is gone. */
  write: (line: AgentEventLine) => Promise<boolean>
  stopped: AbortSignal
  timeoutMs?: number
  untilOrphaned?: (signal: AbortSignal) => Promise<void>
}

/** Follows every host at once, so one that is off never delays another. Returns the exit code. */
export async function watchAgentHosts(
  { hosts, filter, owners, positions }: AgentEventRequest,
  { write, stopped, timeoutMs, untilOrphaned }: AgentWatchRun
): Promise<0 | 1> {
  const reached: Record<string, AgentEventPosition> = { ...positions }
  const ending = new AbortController()
  let reason: 'timeout' | 'stopped' = 'stopped'
  let error: { code: string; message: string } | undefined
  const end = (): void => ending.abort()
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          reason = 'timeout'
          end()
        }, timeoutMs)
  stopped.addEventListener('abort', end, { once: true })
  if (stopped.aborted) {
    end()
  }
  void untilOrphaned?.(ending.signal).then(end)
  const follow = (host: AgentEventHost): Promise<void> => {
    const key = agentEventHostKey(host.environmentId)
    return watchAgentHost(
      {
        host,
        filter,
        owners,
        from: reached[key] ?? null,
        emit: async (line, at) => {
          if (!ending.signal.aborted && !(await write(hostLine(host, line, reached, at)))) {
            end()
          }
        },
        reached: (position) => {
          if (!ending.signal.aborted) {
            reached[key] = position
          }
        }
      },
      ending.signal
    )
  }
  try {
    await Promise.all(hosts.map(follow))
  } catch (failure) {
    error = {
      code: failure instanceof RuntimeClientError ? failure.code : 'unexpected_error',
      message: errorMessage(failure)
    }
  } finally {
    clearTimeout(timer)
    stopped.removeEventListener('abort', end)
    end()
  }
  await write(endLine(error ? { reason: 'error', error } : { reason }, reached))
  return error ? 1 : 0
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
