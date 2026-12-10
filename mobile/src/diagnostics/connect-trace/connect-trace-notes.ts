import type {
  ConnectPath,
  ConnectRelayStart,
  ConnectTrigger
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'

// Fork: what the transport layer tells the connect trace, with no imports of its own, so transport modules
// stay loadable where the trace hub's dependencies are not. The hub registers each host it follows.

/** The old socket's liveness probe: started, answered, or declared dead. */
export type ConnectProbeNote = 'start' | 'reply' | 'dead'
/** A fresh dial raced against the old socket: started, or how it ended. */
export type ConnectRaceNote = 'start' | 'fresh' | 'old' | 'failed'

export type ConnectTraceNoteSink = {
  trigger: (trigger: ConnectTrigger, path: ConnectPath) => void
  relayDialed: (by: Exclude<ConnectRelayStart, 'none'>) => void
  probe?: (note: ConnectProbeNote) => void
  race?: (note: ConnectRaceNote, path: ConnectPath) => void
  path: () => ConnectPath
}

const sinks = new Map<string, ConnectTraceNoteSink>()

export function registerConnectTraceHost(hostId: string, sink: ConnectTraceNoteSink): void {
  sinks.set(hostId, sink)
}

/** Why the next attempt for this host starts (Retry, for one); a live socket starts one at once. */
export function noteConnectTrigger(hostId: string, trigger: ConnectTrigger): void {
  const sink = sinks.get(hostId)
  sink?.trigger(trigger, sink.path())
}

/** The direct head start dialed Relay: when it ran out (`grace`) or at once where direct last failed. */
export function noteConnectRelayDial(hostId: string, by: Exclude<ConnectRelayStart, 'none'>): void {
  sinks.get(hostId)?.relayDialed(by)
}

/** A foreground or network liveness probe of the socket in use started or settled. */
export function noteConnectProbe(hostId: string | undefined, note: ConnectProbeNote): void {
  if (hostId !== undefined) {
    sinks.get(hostId)?.probe?.(note)
  }
}

/** A fresh dial started racing the socket in use, or that race ended. */
export function noteConnectRace(hostId: string, note: ConnectRaceNote): void {
  const sink = sinks.get(hostId)
  sink?.race?.(note, sink.path())
}
