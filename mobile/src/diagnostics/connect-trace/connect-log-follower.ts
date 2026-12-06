import type {
  ConnectFailure,
  ConnectTrigger
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import type { ConnectionLogStore } from '../connection/connection-log-buffer'
import type {
  ConnectionDiagnosticCode,
  ConnectionLogEntry
} from '../connection/connection-log-types'

// Fork: the phone's connection log already names resumes, failure causes and the shell's first paint; the
// connect trace reads those lines as they are written instead of hooking each transport.

const TRIGGERS: Partial<Record<ConnectionDiagnosticCode, ConnectTrigger>> = {
  'app-resumed': 'foreground',
  'network-changed': 'network-change'
}

const FAILURES: Partial<Record<ConnectionDiagnosticCode, ConnectFailure>> = {
  'connect-timeout': 'connect-timeout',
  'handshake-timeout': 'handshake-timeout',
  'authentication-rejected': 'auth-rejected',
  'socket-closed': 'socket-closed',
  'liveness-timeout': 'liveness-timeout',
  'relay-dial-failed': 'relay-failed',
  'relay-session-failed': 'relay-failed',
  'relay-credential-unavailable': 'relay-credential'
}

// The shell lifecycle's one healthy-open line (shell-lifecycle-log.ts).
const PAGE_PAINTED_MESSAGE = 'Web shell: page painted'

export type ConnectLogEvents = {
  trigger: (trigger: ConnectTrigger) => void
  failure: (reason: ConnectFailure) => void
  painted: () => void
}

export function readConnectLogEntry(entry: ConnectionLogEntry, events: ConnectLogEvents): void {
  const code = entry.code
  if (!code) {
    return
  }
  const trigger = TRIGGERS[code]
  if (trigger) {
    events.trigger(trigger)
    return
  }
  const failure = FAILURES[code]
  if (failure) {
    events.failure(failure)
    return
  }
  if (code === 'web-shell-page' && entry.message === PAGE_PAINTED_MESSAGE) {
    events.painted()
  }
}

/** Reads each line appended for `hostId` from now on (folded repeats are not new lines). Returns the stop. */
export function createConnectLogFollower(
  store: Pick<ConnectionLogStore, 'get' | 'subscribe'>,
  hostId: string,
  events: ConnectLogEvents
): () => void {
  let lastId = store.get(hostId).at(-1)?.id ?? null
  return store.subscribe(hostId, () => {
    const entries = store.get(hostId)
    let seen = -1
    for (let index = entries.length - 1; lastId !== null && index >= 0; index -= 1) {
      if (entries[index]?.id === lastId) {
        seen = index
        break
      }
    }
    // A trimmed-away cursor: only the newest line is known to be new.
    const fresh = seen === -1 && lastId !== null ? entries.slice(-1) : entries.slice(seen + 1)
    lastId = entries.at(-1)?.id ?? lastId
    for (const entry of fresh) {
      readConnectLogEntry(entry, events)
    }
  })
}
