// Fork: one persistent line when the mobile relay goes offline (with the coordinator's reason and
// whether a retry is scheduled) and when it is registered again. The coordinator itself publishes
// only the status, so a signed-out host used to go offline without a trace.
import type {
  MobileRelayStatus,
  MobileRelayStatusPublisher
} from '#shared/remote-runtime/relay/mobile-relay-status'
import { writeForkLogLine } from '../../../observability/fork-log-line'
import type { RelayReadiness } from './relay-coordinated-broker'
import type { RelayDeviceBinding } from '../pairing/relay-revoke-outbox'
import { deriveRelayHostId } from '../director/relay-http-client'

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

/**
 * True when phones paired over Relay cannot reach this host until the Orca account signs in again:
 * offline because signed out, and nothing will retry on its own.
 */
export function relayWaitsForSignIn(
  note: RelayStatusNote,
  hasPairedRelayDevices: boolean
): boolean {
  return (
    note.status === 'offline' &&
    note.reason === 'signed_out' &&
    note.retryInSeconds === null &&
    hasPairedRelayDevices
  )
}

/** Phones whose pairing to this host over Relay finished (an open invite is not a phone yet). */
export function hasPairedRelayPhones(
  devices: readonly { scope: string; relayBinding?: RelayDeviceBinding }[],
  relayHostId: string
): boolean {
  return devices.some(
    ({ scope, relayBinding }) =>
      scope === 'mobile' &&
      relayBinding?.relayHostId === relayHostId &&
      relayBinding.inviteExpiresAt === undefined
  )
}

type RelayDeviceSource = {
  getDeviceRegistry(): {
    listDevices(): readonly { scope: string; relayBinding?: RelayDeviceBinding }[]
  } | null
  getE2EEKeypair(): { publicKey: Uint8Array } | null
}

function pairedRelayPhonesOf(runtimeRpc: RelayDeviceSource | undefined): boolean {
  const keypair = runtimeRpc?.getE2EEKeypair()
  const devices = runtimeRpc?.getDeviceRegistry()?.listDevices()
  return keypair && devices
    ? hasPairedRelayPhones(devices, deriveRelayHostId(keypair.publicKey))
    : false
}

/**
 * Publishes as before, then logs from the coordinator's readiness once a retry is scheduled. The
 * last publish argument tells the window that paired phones wait for a sign-in; when the check
 * after the coordinator settles changes it, the latest status is published again with the new value.
 */
export function logRelayStatus(
  {
    onStatus: publish,
    runtimeRpc
  }: { onStatus: MobileRelayStatusPublisher; runtimeRpc?: RelayDeviceSource },
  readReadiness: () => RelayReadiness
): MobileRelayStatusPublisher {
  let last: RelayStatusNote | null = null
  let calls = 0
  let waitsForSignIn = false
  let publishedWaitsForSignIn = false
  return (status, cellUrl, clockOffsetMs, offlineReason) => {
    const call = ++calls
    if (status !== 'offline') {
      waitsForSignIn = false
    }
    publishedWaitsForSignIn = waitsForSignIn
    publish(status, cellUrl, clockOffsetMs, offlineReason, waitsForSignIn)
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
      waitsForSignIn = relayWaitsForSignIn(next, pairedRelayPhonesOf(runtimeRpc))
      // A newer publish has its own check queued behind this one.
      if (call === calls && waitsForSignIn !== publishedWaitsForSignIn) {
        publishedWaitsForSignIn = waitsForSignIn
        publish(status, cellUrl, clockOffsetMs, offlineReason, waitsForSignIn)
      }
    })
  }
}

let lastStartupFailure: string | null = null

/** A relay service that could not be created leaves one line per distinct reason. */
export function noteRelayStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : ''
  const reason = /^[a-z][a-z0-9_]{0,47}$/.test(message) ? message : 'unknown'
  if (reason === lastStartupFailure) {
    return
  }
  lastStartupFailure = reason
  writeForkLogLine('fork.relay.status', `[relay] startup failed reason=${reason}`, {
    status: 'startup-failed',
    reason
  })
}
