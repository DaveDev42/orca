import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMobileRelayLivenessWatchdog,
  noteRelayProbeReply,
  probeRelayOnForeground
} from './mobile-relay-liveness-watchdog'
import {
  DECISIVE_PROBE_TIMEOUT_MS,
  LIVENESS_REQUEST_ID_PREFIX
} from '../rpc/rpc-session-liveness-watchdog'
import {
  registerConnectTraceHost,
  type ConnectProbeNote
} from '../../diagnostics/connect-trace/connect-trace-notes'

// Fork: the connect trace hears when a foreground or network probe of the session in use starts and when a probe
// declares it dead (replies are noted where the session routes them).
describe('relay liveness probe notes', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(hostId: string) {
    const notes: ConnectProbeNote[] = []
    registerConnectTraceHost(hostId, {
      trigger: () => {},
      relayDialed: () => {},
      probe: (note) => notes.push(note),
      path: () => 'relay'
    })
    const onTerminate = vi.fn()
    const watchdog = createMobileRelayLivenessWatchdog({
      logSessionId: 's1',
      timeoutMessage: 'Relay health check failed',
      requestTimeoutMs: 30_000,
      hasWrittenPending: () => false,
      isConnected: () => true,
      sendFrame: () => true,
      onTerminate,
      hostId
    })
    const identity = {}
    watchdog.start(identity)
    return { notes, watchdog, identity, onTerminate }
  }

  it('notes the start of a resume or network probe but not a focus probe', () => {
    const s = setup('host-notes-1')
    probeRelayOnForeground(s.watchdog, s.identity, 'focus', 'host-notes-1')
    expect(s.notes).toEqual([])
    probeRelayOnForeground(s.watchdog, s.identity, 'network-change', 'host-notes-1')
    expect(s.notes).toEqual(['start'])
  })

  it('notes dead when the network probe runs out its two strikes', () => {
    const s = setup('host-notes-2')
    probeRelayOnForeground(s.watchdog, s.identity, 'network-change', 'host-notes-2')
    vi.advanceTimersByTime(DECISIVE_PROBE_TIMEOUT_MS * 2)
    expect(s.notes).toEqual(['start', 'dead'])
    expect(s.onTerminate).toHaveBeenCalled()
  })

  it('notes a reply only for liveness probe responses', () => {
    const s = setup('host-notes-4')
    noteRelayProbeReply(s.watchdog, s.identity, 'rpc-7-1700000000000', 'host-notes-4')
    expect(s.notes).toEqual([])
    noteRelayProbeReply(s.watchdog, s.identity, `${LIVENESS_REQUEST_ID_PREFIX}3`, 'host-notes-4')
    expect(s.notes).toEqual(['reply'])
  })

  it('says nothing without a host', () => {
    const s = setup('host-notes-3')
    probeRelayOnForeground(s.watchdog, s.identity, 'app-resume')
    expect(s.notes).toEqual([])
  })
})
