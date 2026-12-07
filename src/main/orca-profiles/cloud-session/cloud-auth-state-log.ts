// Fork: one persistent line whenever the Orca account sign-in state changes, so a relay that went
// quiet (for example after a long sleep) leaves a reason behind. Only a state, a reason enum and an
// HTTP status are written: no tokens, emails or ids.
import { writeForkLogLine } from '../../observability/fork-log-line'
import { OrcaCloudRequestError } from '../cloud-auth/profile-cloud-client'
import { AmbiguousRefreshReplayBlockedError } from './profile-cloud-refresh-replay-guard'

export type CloudAuthState = 'signed-in' | 'signed-out' | 'session-expired' | 'refresh-failed'

export type CloudAuthNote = {
  state: CloudAuthState
  reason: string
  http?: number
}

const SERVER_CODE = /^[a-z][a-z0-9_]{0,47}$/
const SYSTEM_CODE = /^E[A-Z0-9_]{2,31}$/
const CHROMIUM_NET_ERROR = /^net::(ERR_[A-Z0-9_]{1,48})$/

/** Maps a failed session read or refresh to a reason that is safe to persist. */
export function cloudAuthFailureNote(error: unknown): CloudAuthNote {
  if (error instanceof OrcaCloudRequestError) {
    const reason =
      error.errorCode && SERVER_CODE.test(error.errorCode)
        ? error.errorCode
        : `http_${error.statusCode}`
    return { state: 'refresh-failed', reason, http: error.statusCode }
  }
  if (error instanceof AmbiguousRefreshReplayBlockedError) {
    return { state: 'refresh-failed', reason: 'replay_blocked' }
  }
  if (!(error instanceof Error)) {
    return { state: 'refresh-failed', reason: 'unknown' }
  }
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return { state: 'refresh-failed', reason: 'timeout' }
  }
  if (error.message === 'stale_cloud_session_mutation') {
    return { state: 'refresh-failed', reason: 'stale_session' }
  }
  const netError = CHROMIUM_NET_ERROR.exec(error.message)?.[1]
  if (netError) {
    return { state: 'refresh-failed', reason: netError.toLowerCase() }
  }
  const code = (error.cause as { code?: unknown } | undefined)?.code
  if (typeof code === 'string' && SYSTEM_CODE.test(code)) {
    return { state: 'refresh-failed', reason: code.toLowerCase() }
  }
  return { state: 'refresh-failed', reason: 'network_or_unknown' }
}

/** The line for a state change, or null when nothing changed. */
export function cloudAuthStateLine(prev: CloudAuthNote | null, next: CloudAuthNote): string | null {
  if (prev && prev.state === next.state && prev.reason === next.reason && prev.http === next.http) {
    return null
  }
  // Right after an expiry every read finds no session; the expiry line already says why.
  if (prev?.state === 'session-expired' && next.state === 'signed-out') {
    return null
  }
  const http = next.http === undefined ? '' : ` http=${next.http}`
  return `[orca-cloud] account ${next.state} reason=${next.reason}${http}`
}

let lastNote: CloudAuthNote | null = null

export function noteCloudAuthState(next: CloudAuthNote): void {
  const line = cloudAuthStateLine(lastNote, next)
  lastNote = next
  if (line) {
    writeForkLogLine('fork.orca-cloud.account-state', line, {
      state: next.state,
      reason: next.reason,
      http: next.http ?? null
    })
  }
}
