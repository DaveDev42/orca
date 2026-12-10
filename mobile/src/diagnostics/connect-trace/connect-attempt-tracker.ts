import {
  CONNECT_PHASES,
  type ConnectFailure,
  type ConnectPath,
  type ConnectPhase,
  type ConnectProbeOutcome,
  type ConnectRaceOutcome,
  type ConnectRelayStart,
  type ConnectTraceRecord,
  type ConnectTrigger
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { ConnectProbeNote, ConnectRaceNote } from './connect-trace-notes'

// Fork: follows one host's connection attempts and writes one record per attempt (see
// mobile-connect-trace-line.ts). An attempt starts at a dial, or at a foreground/network nudge on a socket that
// is still up; it ends at the first terminal frame, at `settleMs` after it came up, when it drops, or when it
// fails before connecting. Offsets are monotonic milliseconds from its start.

/** How long an attempt that came up waits for a page paint or a terminal frame before it is written as is. */
export const CONNECT_ATTEMPT_SETTLE_MS = 20_000
/** An attempt still dialing after this is written as given up; the transport keeps retrying on its own. */
export const CONNECT_ATTEMPT_MAX_MS = 120_000

type Attempt = {
  start: number
  trig: ConnectTrigger
  reused: boolean
  // The nudged socket dropped, so this attempt dials a new one.
  replaced: boolean
  up: boolean
  relay: ConnectRelayStart
  path: ConnectPath
  failure: ConnectFailure | null
  last: ConnectPhase
  at: Partial<Record<Exclude<ConnectPhase, 'start'>, number>>
  bg: boolean
  probe: { start: number; end?: number; out?: ConnectProbeOutcome } | null
  race: { start: number; out?: ConnectRaceOutcome } | null
}

export type ConnectAttemptTrackerDeps = {
  now: () => number
  emit: (record: ConnectTraceRecord) => void
  /** (Re)arms the one timer this tracker keeps; `null` clears it. */
  schedule: (run: (() => void) | null, ms: number) => void
  /** Whether the app is in the background right now; an attempt begun there is flagged `bg`. */
  isBackground?: () => boolean
}

const DIALING = new Set<ConnectionState>(['connecting', 'handshaking', 'reconnecting'])

export class ConnectAttemptTracker {
  private attempt: Attempt | null = null
  private pendingTrigger: ConnectTrigger | null = null
  private dialedBefore = false
  private connected = false

  constructor(private readonly deps: ConnectAttemptTrackerDeps) {}

  /** A reason for the next attempt; on a socket that is still up it starts one that may reuse it. */
  trigger(trig: ConnectTrigger, path: ConnectPath): void {
    if (this.attempt && !this.attempt.up) {
      return
    }
    if (this.connected) {
      this.finish()
      this.begin(trig, true)
      if (this.attempt) {
        this.attempt.path = path
      }
      return
    }
    this.pendingTrigger = trig
  }

  state(next: ConnectionState, path: ConnectPath): void {
    const wasConnected = this.connected
    this.connected = next === 'connected'
    if (next === 'connected') {
      this.onConnected(path, wasConnected)
      return
    }
    const attempt = this.attempt
    if (wasConnected && attempt) {
      if (attempt.reused && !attempt.replaced && !attempt.up) {
        // The nudged socket was dead: the same attempt now times the redial.
        attempt.replaced = true
        attempt.up = false
        this.deps.schedule(() => this.giveUp(), CONNECT_ATTEMPT_MAX_MS)
      } else {
        this.finish()
      }
    }
    if (DIALING.has(next)) {
      if (!this.attempt) {
        this.begin(this.pendingTrigger ?? (this.dialedBefore ? 'retry' : 'cold-start'), false)
      }
      if (next === 'handshaking') {
        this.stamp('open')
      }
      return
    }
    // Disconnected or refused before connecting.
    if (this.attempt && !this.attempt.up) {
      this.attempt.failure ??= next === 'auth-failed' ? 'auth-rejected' : 'unknown'
      this.finish()
    }
  }

  relayDialed(by: Exclude<ConnectRelayStart, 'none'>): void {
    if (this.attempt && this.attempt.relay === 'none') {
      this.attempt.relay = by
    }
  }

  failure(reason: ConnectFailure): void {
    if (this.attempt && !this.attempt.up) {
      this.attempt.failure = reason
    }
  }

  /** The old socket's liveness probe; only the first probe of an attempt is timed. */
  probe(note: ConnectProbeNote): void {
    const attempt = this.attempt
    if (!attempt) {
      return
    }
    if (note === 'start') {
      attempt.probe ??= { start: this.offset(attempt) }
      return
    }
    if (attempt.probe && attempt.probe.out === undefined) {
      attempt.probe.end = this.offset(attempt)
      attempt.probe.out = note
    }
  }

  /** A fresh dial raced against the old socket. A fresh win means the old socket did not serve. */
  race(note: ConnectRaceNote, path: ConnectPath): void {
    const attempt = this.attempt
    if (!attempt) {
      return
    }
    if (note === 'start') {
      attempt.race ??= { start: this.offset(attempt) }
      return
    }
    if (!attempt.race || attempt.race.out !== undefined) {
      return
    }
    attempt.race.out = note
    // The old socket closed under its probe; a later probe belongs to the new socket.
    if (note === 'fresh' && attempt.probe && attempt.probe.out === undefined) {
      attempt.probe.end = this.offset(attempt)
      attempt.probe.out = 'cut'
    }
    if (note === 'fresh' && !attempt.up) {
      attempt.replaced = true
      attempt.up = true
      attempt.path = path
      this.stamp('e2ee')
      this.deps.schedule(() => this.finish(), CONNECT_ATTEMPT_SETTLE_MS)
    }
  }

  /** A reply, a painted page or a terminal frame; a frame completes an attempt that is up. */
  phase(phase: 'rpc' | 'paint' | 'frame'): void {
    const attempt = this.attempt
    if (!attempt || attempt.at[phase] !== undefined) {
      return
    }
    // A reply before the new socket is up answered a request on the old one.
    if (phase === 'rpc' && !attempt.up && !(attempt.reused && !attempt.replaced)) {
      return
    }
    // A reply on a reused socket is what proves it alive.
    if (phase === 'rpc' && attempt.reused && !attempt.replaced && !attempt.up) {
      attempt.up = true
      this.deps.schedule(() => this.finish(), CONNECT_ATTEMPT_SETTLE_MS)
    }
    this.stamp(phase)
    if (phase === 'frame' && attempt.up) {
      this.finish()
    }
  }

  /** Writes what the attempt underway has reached; used when the host entry closes. */
  close(): void {
    this.finish()
    this.connected = false
  }

  private begin(trig: ConnectTrigger, reused: boolean): void {
    this.dialedBefore = true
    this.pendingTrigger = null
    this.attempt = {
      start: this.deps.now(),
      trig,
      reused,
      replaced: false,
      up: false,
      relay: 'none',
      path: 'none',
      failure: null,
      last: 'start',
      at: {},
      bg: this.deps.isBackground?.() ?? false,
      probe: null,
      race: null
    }
    this.deps.schedule(() => this.giveUp(), CONNECT_ATTEMPT_MAX_MS)
  }

  private onConnected(path: ConnectPath, wasConnected: boolean): void {
    if (wasConnected) {
      return
    }
    if (!this.attempt) {
      this.begin(this.pendingTrigger ?? (this.dialedBefore ? 'retry' : 'cold-start'), false)
    }
    const attempt = this.attempt
    if (!attempt) {
      return
    }
    attempt.path = path
    attempt.up = true
    this.stamp('e2ee')
    this.deps.schedule(() => this.finish(), CONNECT_ATTEMPT_SETTLE_MS)
  }

  private offset(attempt: Attempt): number {
    return Math.max(0, this.deps.now() - attempt.start)
  }

  private stamp(phase: Exclude<ConnectPhase, 'start'>): void {
    const attempt = this.attempt
    if (!attempt) {
      return
    }
    attempt.at[phase] = this.offset(attempt)
    if (CONNECT_PHASES.indexOf(phase) > CONNECT_PHASES.indexOf(attempt.last)) {
      attempt.last = phase
    }
  }

  private giveUp(): void {
    const attempt = this.attempt
    if (attempt && !attempt.up) {
      // A nudged socket that never answered nor dropped was not shown to fail.
      if (attempt.reused && !attempt.replaced) {
        attempt.up = true
      } else {
        attempt.failure ??= 'gave-up'
      }
    }
    this.finish()
  }

  private finish(): void {
    const attempt = this.attempt
    if (!attempt) {
      return
    }
    this.attempt = null
    this.deps.schedule(null, 0)
    const served = attempt.reused && !attempt.replaced
    this.deps.emit({
      e: 'connect',
      trig: attempt.trig,
      path: attempt.up ? attempt.path : 'none',
      relay: attempt.relay,
      reused: served ? 1 : 0,
      last: attempt.last,
      ...(attempt.up ? {} : { fail: attempt.failure ?? 'unknown' }),
      ...attempt.at,
      ...(attempt.bg ? { bg: 1 as const } : {}),
      ...(attempt.probe
        ? {
            probe: attempt.probe.start,
            ...(attempt.probe.end === undefined ? {} : { probeEnd: attempt.probe.end }),
            probeOut: attempt.probe.out ?? 'cut'
          }
        : {}),
      ...(attempt.race ? { race: attempt.race.start, raceOut: attempt.race.out ?? 'cut' } : {})
    })
  }
}
