import {
  APPEND_MOBILE_CONNECT_TRACE_METHOD,
  connectTraceLine,
  type ConnectPath,
  type ConnectTraceRecord
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import { currentMobileDeviceIdentity } from '../../pairing/mobile-device-identity'
import {
  createAudioTraceFlusher,
  type AudioTraceFlusher,
  type AudioTraceLine,
  type AudioTraceRead
} from '../../platform/audio-capture/audio-trace-flusher'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { connectionLogStore } from '../connection/persisted-connection-log-store'
import { ConnectAttemptTracker } from './connect-attempt-tracker'
import { createConnectLogFollower } from './connect-log-follower'
import { sendConnectTraceBatch } from './connect-trace-rpc'
import { registerConnectTraceHost } from './connect-trace-notes'
import { isAppInBackground } from '../../transport/connection/socket-deadline-clock'

// Fork: one record per connection attempt, kept per host in memory and shipped to that host (the one the
// attempt was about) into <userData>/mobile-connect-trace.ndjson, the way the audio trace goes. Always on,
// like the fork's other traces.
export const MOBILE_CONNECT_TRACE_ENABLED = true

const RING_LINES = 200
const FLUSH_DELAY_MS = 3_000

const boot = `ct-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`
// One step counter for every host, so two rows of the same desktop never share a step.
let step = 0

type HostTrace = {
  tracker: ConnectAttemptTracker
  ring: AudioTraceLine[]
  dropped: number
  flusher: AudioTraceFlusher<UnvalidatedRpcRequestPort>
  client: RpcClient | null
  timer: ReturnType<typeof setTimeout> | null
}

const hosts = new Map<string, HostTrace>()

function monotonicNow(): number {
  return globalThis.performance?.now() ?? Date.now()
}

function pathOf(client: RpcClient | null): ConnectPath {
  return client?.getActivePath?.() ?? 'none'
}

function readHostRing(trace: HostTrace, afterStep: number, limit: number): AudioTraceRead {
  const after = trace.ring.filter((line) => line.step > afterStep)
  return {
    boot,
    lastStep: trace.ring.at(-1)?.step ?? 0,
    dropped: trace.dropped,
    lines: limit > 0 ? after.slice(0, limit) : after
  }
}

function hostTrace(hostId: string): HostTrace {
  const existing = hosts.get(hostId)
  if (existing) {
    return existing
  }
  const trace: HostTrace = {
    ring: [],
    dropped: 0,
    client: null,
    timer: null,
    flusher: createAudioTraceFlusher<UnvalidatedRpcRequestPort>({
      read: (afterStep, limit) => readHostRing(trace, afterStep, limit),
      send: (client, batch) => {
        const identity = currentMobileDeviceIdentity()
        return sendConnectTraceBatch(client, batch, {
          device: identity?.deviceName ?? identity?.modelName,
          build: identity?.buildNumber
        })
      },
      setTimer: (run, ms) => setTimeout(run, ms),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the timer handle only ever comes from the setTimer above
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
    }),
    tracker: new ConnectAttemptTracker({
      now: monotonicNow,
      emit: (record) => recordAttempt(trace, record),
      isBackground: isAppInBackground,
      schedule: (run, ms) => {
        if (trace.timer !== null) {
          clearTimeout(trace.timer)
          trace.timer = null
        }
        if (run) {
          trace.timer = setTimeout(run, ms)
        }
      }
    })
  }
  hosts.set(hostId, trace)
  registerConnectTraceHost(hostId, {
    trigger: (trigger, path) => trace.tracker.trigger(trigger, path),
    relayDialed: (by) => trace.tracker.relayDialed(by),
    probe: (note) => trace.tracker.probe(note),
    race: (note, path) => trace.tracker.race(note, path),
    path: () => pathOf(trace.client)
  })
  return trace
}

function recordAttempt(trace: HostTrace, record: ConnectTraceRecord): void {
  const text = connectTraceLine(record)
  if (text === null) {
    return
  }
  step += 1
  trace.ring.push({ ms: Date.now(), step, text })
  if (trace.ring.length > RING_LINES) {
    trace.ring.shift()
    trace.dropped += 1
  }
  trace.flusher.request('lines', FLUSH_DELAY_MS)
}

/**
 * Follows one host client's attempts: its states, its first reply and terminal frame, and the connection log's
 * resume, failure and page-paint lines. Ships records while it is connected. Returns the detach.
 */
export function attachConnectTrace(hostId: string, client: RpcClient): () => void {
  if (!MOBILE_CONNECT_TRACE_ENABLED) {
    return () => {}
  }
  const trace = hostTrace(hostId)
  const { tracker } = trace
  trace.client = client
  let detachFlush: (() => void) | null = null
  const onState = (next: ReturnType<RpcClient['getState']>): void => {
    tracker.state(next, pathOf(client))
    if (next === 'connected') {
      detachFlush ??= trace.flusher.attach(hostId, client)
    } else {
      detachFlush?.()
      detachFlush = null
    }
  }
  const unsubscribeState = client.onStateChange(onState)
  onState(client.getState())

  const sendRequest = client.sendRequest
  client.sendRequest = (method, params, options) =>
    sendRequest.call(client, method, params, options).then((reply) => {
      if (reply.ok && method !== APPEND_MOBILE_CONNECT_TRACE_METHOD) {
        tracker.phase('rpc')
      }
      return reply
    })
  const subscribe = client.subscribe
  client.subscribe = (method, params, onData, options) =>
    subscribe.call(
      client,
      method,
      params,
      method === 'terminal.subscribe'
        ? (data) => {
            tracker.phase('frame')
            onData(data)
          }
        : onData,
      options
    )

  const stopLog = createConnectLogFollower(connectionLogStore, hostId, {
    trigger: (trigger) => tracker.trigger(trigger, pathOf(client)),
    failure: (reason) => tracker.failure(reason),
    painted: () => tracker.phase('paint')
  })

  return () => {
    stopLog()
    unsubscribeState()
    client.sendRequest = sendRequest
    client.subscribe = subscribe
    detachFlush?.()
    detachFlush = null
    if (trace.client === client) {
      trace.client = null
      tracker.close()
    }
  }
}
