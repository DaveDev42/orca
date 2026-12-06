// Fork: one line per phone connection attempt in <userData>/mobile-connect-trace.ndjson on the desktop, to
// measure where reconnect time goes before choosing a transport. Only enums, flags and millisecond offsets from
// the attempt's start pass; no address, relay host, token, pairing data or content ever does. No zod: the phone
// imports this, and the batch reuses the audio trace's line shape, so the host re-checks each line here.

export const APPEND_MOBILE_CONNECT_TRACE_METHOD = 'diagnostics.appendMobileConnectTrace' as const

/** What started the attempt: the app's first dial, a return to the foreground, a network move, Retry, or a redial. */
export const CONNECT_TRIGGERS = [
  'cold-start',
  'foreground',
  'network-change',
  'manual',
  'retry'
] as const
/** The phases, in order; each one's offset is milliseconds from the attempt's start. */
export const CONNECT_PHASES = ['start', 'open', 'e2ee', 'rpc', 'paint', 'frame'] as const
/** The path that carried the attempt when it connected; `none` when it never did. */
export const CONNECT_PATHS = ['lan', 'tailscale', 'relay', 'none'] as const
/** How Relay was dialed during the attempt: by the direct head start running out, at once, or not by the timer. */
export const CONNECT_RELAY_STARTS = ['grace', 'immediate', 'none'] as const
export const CONNECT_FAILURES = [
  'connect-timeout',
  'handshake-timeout',
  'auth-rejected',
  'socket-closed',
  'liveness-timeout',
  'relay-failed',
  'relay-credential',
  'gave-up',
  'unknown'
] as const

export type ConnectTrigger = (typeof CONNECT_TRIGGERS)[number]
export type ConnectPhase = (typeof CONNECT_PHASES)[number]
export type ConnectPath = (typeof CONNECT_PATHS)[number]
export type ConnectRelayStart = (typeof CONNECT_RELAY_STARTS)[number]
export type ConnectFailure = (typeof CONNECT_FAILURES)[number]

export type ConnectTraceRecord = {
  e: 'connect'
  trig: ConnectTrigger
  path: ConnectPath
  relay: ConnectRelayStart
  /** 1 when the attempt began on a socket that was still up (a foreground or network nudge) and it served. */
  reused: 0 | 1
  /** Furthest phase reached. */
  last: ConnectPhase
  /** Present only when the attempt ended before connecting. */
  fail?: ConnectFailure
  open?: number
  e2ee?: number
  rpc?: number
  paint?: number
  frame?: number
}

const OFFSET_PHASES = ['open', 'e2ee', 'rpc', 'paint', 'frame'] as const
// Ten minutes: anything longer is not one attempt.
const MAX_OFFSET_MS = 600_000

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

/**
 * The line text for one attempt, or null when a required field is missing or unknown. Fields outside the
 * record and offsets that are not finite, negative or implausibly long are dropped, so no text can ride along.
 */
export function connectTraceLine(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const v = value as Record<string, unknown>
  if (
    v.e !== 'connect' ||
    !oneOf(CONNECT_TRIGGERS, v.trig) ||
    !oneOf(CONNECT_PATHS, v.path) ||
    !oneOf(CONNECT_RELAY_STARTS, v.relay) ||
    !oneOf(CONNECT_PHASES, v.last) ||
    (v.reused !== 0 && v.reused !== 1)
  ) {
    return null
  }
  const line: ConnectTraceRecord = {
    e: 'connect',
    trig: v.trig,
    path: v.path,
    relay: v.relay,
    reused: v.reused,
    last: v.last
  }
  if (oneOf(CONNECT_FAILURES, v.fail)) {
    line.fail = v.fail
  }
  for (const phase of OFFSET_PHASES) {
    const ms = v[phase]
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= MAX_OFFSET_MS) {
      line[phase] = Math.round(ms)
    }
  }
  return JSON.stringify(line)
}
