// Fork: one persistent line when the mobile relay goes offline (with the coordinator's reason and
// whether a retry is scheduled) and when it is registered again. The coordinator itself publishes
// only the status, so a signed-out host used to go offline without a trace.
import type {
  MobileRelayStatus,
  MobileRelayStatusPublisher
} from '../../../../shared/remote-runtime/relay/mobile-relay-status'
import { writeForkLogLine } from '../../../observability/fork-log-line'
import type { RelayReadiness } from './relay-auth-coordinator'

export type RelayStatusNote = {
  status: MobileRelayStatus
  reason: string | null
  /** Seconds until the scheduled retry; null when nothing will retry on its own. */
  retryInSeconds: number | null
}

export function relayStatusNote(
  status: MobileRelayStatus,
  readiness: RelayReadiness,
  now: number
): RelayStatusNote {
  if (readiness.ready) {
    return { status, reason: null, retryInSeconds: null }
  }
  const retryInSeconds =
    readiness.retryAt === null ? null : Math.max(0, Math.round((readiness.retryAt - now) / 1000))
  return { status, reason: readiness.reason, retryInSeconds }
}

/** The line for a change worth keeping, or null. Repeated retries with the same reason stay quiet. */
export function relayStatusLine(
  prev: RelayStatusNote | null,
  next: RelayStatusNote
): string | null {
  if (next.status === 'registered') {
    return prev?.status === 'offline' ? '[relay] registered again' : null
  }
  if (next.status !== 'offline') {
    return null
  }
  const retrying = next.retryInSeconds !== null
  if (
    prev?.status === 'offline' &&
    prev.reason === next.reason &&
    (prev.retryInSeconds !== null) === retrying
  ) {
    return null
  }
  const reason = next.reason ?? 'unknown'
  return retrying
    ? `[relay] offline reason=${reason}, retry in ${next.retryInSeconds}s`
    : `[relay] offline reason=${reason}, no retry scheduled`
}

/** Publishes as before, then logs from the coordinator's readiness once a retry is scheduled. */
export function logRelayStatus(
  publish: MobileRelayStatusPublisher,
  readReadiness: () => RelayReadiness
): MobileRelayStatusPublisher {
  let last: RelayStatusNote | null = null
  return (status, cellUrl, clockOffsetMs) => {
    publish(status, cellUrl, clockOffsetMs)
    if (status === 'connecting' || status === 'draining') {
      return
    }
    // The coordinator schedules its retry right after publishing offline.
    queueMicrotask(() => {
      const next = relayStatusNote(status, readReadiness(), Date.now())
      const line = relayStatusLine(last, next)
      last = next
      if (line) {
        writeForkLogLine('fork.relay.status', line, {
          status: next.status,
          reason: next.reason,
          retryInSeconds: next.retryInSeconds
        })
      }
    })
  }
}
