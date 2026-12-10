import { describe, expect, it } from 'vitest'
import {
  connectTraceLine,
  type ConnectTraceRecord
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import {
  CONNECT_ATTEMPT_MAX_MS,
  CONNECT_ATTEMPT_SETTLE_MS,
  ConnectAttemptTracker
} from './connect-attempt-tracker'
import { createConnectLogFollower } from './connect-log-follower'
import type { ConnectionLogEntry } from '../connection/connection-log-types'

function harness() {
  let now = 0
  const records: ConnectTraceRecord[] = []
  let timer: { run: () => void; at: number } | null = null
  const tracker = new ConnectAttemptTracker({
    now: () => now,
    emit: (record) => records.push(record),
    schedule: (run, ms) => {
      timer = run ? { run, at: now + ms } : null
    }
  })
  return {
    tracker,
    records,
    at(ms: number) {
      now = ms
      const due = timer
      if (due && due.at <= now) {
        timer = null
        due.run()
      }
    }
  }
}

describe('connect attempt tracker', () => {
  it('times a cold start through to the first terminal frame', () => {
    const h = harness()
    h.tracker.state('connecting', 'none')
    h.at(2500)
    h.tracker.relayDialed('grace')
    h.at(2900)
    h.tracker.state('handshaking', 'relay')
    h.at(3300)
    h.tracker.state('connected', 'relay')
    h.at(3400)
    h.tracker.phase('rpc')
    h.at(5000)
    h.tracker.phase('paint')
    h.at(5600)
    h.tracker.phase('frame')
    expect(h.records).toEqual([
      {
        e: 'connect',
        trig: 'cold-start',
        path: 'relay',
        relay: 'grace',
        reused: 0,
        last: 'frame',
        open: 2900,
        e2ee: 3300,
        rpc: 3400,
        paint: 5000,
        frame: 5600
      }
    ])
    // The record is exactly what the host keeps.
    expect(JSON.parse(connectTraceLine(h.records[0]) ?? 'null')).toEqual(h.records[0])
  })

  it('writes an attempt that came up but showed no terminal once it settles', () => {
    const h = harness()
    h.tracker.state('connecting', 'none')
    h.tracker.state('connected', 'lan')
    h.at(CONNECT_ATTEMPT_SETTLE_MS)
    expect(h.records).toEqual([
      {
        e: 'connect',
        trig: 'cold-start',
        path: 'lan',
        relay: 'none',
        reused: 0,
        last: 'e2ee',
        e2ee: 0
      }
    ])
  })

  it('records a failed dial with its reason, and the redial as a retry', () => {
    const h = harness()
    h.tracker.state('connecting', 'none')
    h.at(400)
    h.tracker.state('handshaking', 'none')
    h.at(10_400)
    h.tracker.failure('handshake-timeout')
    h.tracker.state('disconnected', 'none')
    h.tracker.state('reconnecting', 'none')
    expect(h.records).toEqual([
      {
        e: 'connect',
        trig: 'cold-start',
        path: 'none',
        relay: 'none',
        reused: 0,
        last: 'open',
        fail: 'handshake-timeout',
        open: 400
      }
    ])
    h.tracker.state('connected', 'tailscale')
    h.tracker.close()
    expect(h.records[1]).toMatchObject({ trig: 'retry', path: 'tailscale', reused: 0 })
  })

  it('a foreground return on a live socket is one attempt that the first reply proves', () => {
    const h = harness()
    h.tracker.state('connected', 'relay')
    h.tracker.close()
    h.tracker.state('connected', 'relay')
    h.at(10_000)
    h.tracker.trigger('foreground', 'relay')
    h.at(10_180)
    h.tracker.phase('rpc')
    h.at(10_500)
    h.tracker.phase('frame')
    expect(h.records.at(-1)).toEqual({
      e: 'connect',
      trig: 'foreground',
      path: 'relay',
      relay: 'none',
      reused: 1,
      last: 'frame',
      rpc: 180,
      frame: 500
    })
  })

  it('a foreground return on a dead socket times the detection and the redial together', () => {
    const h = harness()
    h.tracker.state('connected', 'lan')
    h.tracker.close()
    h.tracker.state('connected', 'lan')
    h.at(1_000)
    h.tracker.trigger('foreground', 'lan')
    h.at(5_000)
    h.tracker.failure('liveness-timeout')
    h.tracker.state('reconnecting', 'lan')
    h.at(5_100)
    h.tracker.state('handshaking', 'lan')
    h.at(5_300)
    h.tracker.state('connected', 'lan')
    h.at(5_300 + CONNECT_ATTEMPT_SETTLE_MS)
    expect(h.records.at(-1)).toEqual({
      e: 'connect',
      trig: 'foreground',
      path: 'lan',
      relay: 'none',
      reused: 0,
      last: 'e2ee',
      open: 4100,
      e2ee: 4300
    })
  })

  it('takes Retry as the next attempt trigger and gives up on a dial that never ends', () => {
    const h = harness()
    h.tracker.trigger('manual', 'none')
    h.tracker.state('connecting', 'none')
    h.at(CONNECT_ATTEMPT_MAX_MS)
    expect(h.records).toEqual([
      {
        e: 'connect',
        trig: 'manual',
        path: 'none',
        relay: 'none',
        reused: 0,
        last: 'start',
        fail: 'gave-up'
      }
    ])
  })
})

describe('connect attempt tracker: probe and fresh dial race', () => {
  function connectedHarness(background = false) {
    let now = 0
    const records: ConnectTraceRecord[] = []
    let timer: { run: () => void; at: number } | null = null
    const tracker = new ConnectAttemptTracker({
      now: () => now,
      emit: (record) => records.push(record),
      schedule: (run, ms) => {
        timer = run ? { run, at: now + ms } : null
      },
      isBackground: () => background
    })
    tracker.state('connected', 'tailscale')
    tracker.close()
    tracker.state('connected', 'tailscale')
    return {
      tracker,
      records,
      at(ms: number) {
        now = ms
        const due = timer
        if (due && due.at <= now) {
          timer = null
          due.run()
        }
      }
    }
  }

  it('stamps when the old socket probe started and ended, and that it answered', () => {
    const h = connectedHarness()
    h.at(1_000)
    h.tracker.trigger('network-change', 'tailscale')
    h.at(1_010)
    h.tracker.probe('start')
    h.at(1_300)
    h.tracker.probe('reply')
    h.tracker.probe('dead')
    h.at(1_400)
    h.tracker.phase('rpc')
    h.at(1_400 + CONNECT_ATTEMPT_SETTLE_MS)
    const record = h.records.at(-1)
    expect(record).toEqual({
      e: 'connect',
      trig: 'network-change',
      path: 'tailscale',
      relay: 'none',
      reused: 1,
      last: 'rpc',
      rpc: 400,
      probe: 10,
      probeEnd: 300,
      probeOut: 'reply'
    })
    expect(JSON.parse(connectTraceLine(record) ?? 'null')).toEqual(record)
  })

  it('a fresh dial that wins counts as a replaced socket that came up, and cuts the old probe', () => {
    const h = connectedHarness()
    h.at(1_000)
    h.tracker.trigger('foreground', 'tailscale')
    h.tracker.race('start', 'tailscale')
    h.at(1_005)
    h.tracker.probe('start')
    h.at(2_200)
    h.tracker.race('fresh', 'tailscale')
    // A later probe on the new socket does not end the old one's.
    h.tracker.probe('reply')
    h.at(2_300)
    h.tracker.phase('rpc')
    h.at(2_300 + CONNECT_ATTEMPT_SETTLE_MS)
    expect(h.records.at(-1)).toEqual({
      e: 'connect',
      trig: 'foreground',
      path: 'tailscale',
      relay: 'none',
      reused: 0,
      last: 'rpc',
      e2ee: 1_200,
      rpc: 1_300,
      probe: 5,
      probeEnd: 1_200,
      probeOut: 'cut',
      race: 0,
      raceOut: 'fresh'
    })
  })

  it('keeps the old socket as served when it answered before the fresh dial', () => {
    const h = connectedHarness()
    h.at(1_000)
    h.tracker.trigger('network-change', 'lan')
    h.tracker.race('start', 'lan')
    h.tracker.probe('start')
    h.at(1_050)
    h.tracker.probe('reply')
    h.tracker.race('old', 'lan')
    h.tracker.phase('rpc')
    h.at(1_050 + CONNECT_ATTEMPT_SETTLE_MS)
    expect(h.records.at(-1)).toMatchObject({
      reused: 1,
      probeOut: 'reply',
      race: 0,
      raceOut: 'old'
    })
  })

  it('writes an unfinished probe and race as cut, and flags an attempt begun in the background', () => {
    const h = connectedHarness(true)
    h.at(1_000)
    h.tracker.trigger('network-change', 'lan')
    h.tracker.race('start', 'lan')
    h.tracker.probe('start')
    h.tracker.close()
    expect(h.records.at(-1)).toMatchObject({
      bg: 1,
      probe: 0,
      probeOut: 'cut',
      race: 0,
      raceOut: 'cut'
    })
    expect(h.records.at(-1)).not.toHaveProperty('probeEnd')
  })

  it('ignores probe and race notes with no attempt underway', () => {
    const h = connectedHarness()
    // The connect in the harness settles; nothing is underway afterwards.
    h.at(CONNECT_ATTEMPT_SETTLE_MS)
    const settled = h.records.length
    h.tracker.probe('start')
    h.tracker.race('start', 'lan')
    h.tracker.race('fresh', 'lan')
    h.at(CONNECT_ATTEMPT_MAX_MS * 2)
    expect(h.records).toHaveLength(settled)
    expect(h.records.at(-1)).not.toHaveProperty('probe')
    expect(h.records.at(-1)).not.toHaveProperty('race')
  })
})

describe('connect log follower', () => {
  it('reads resumes, failures and the first paint from new log lines only', () => {
    const entries: ConnectionLogEntry[] = [
      { id: 'old', ts: 1, level: 'info', message: 'x', code: 'app-resumed' }
    ]
    let notify = () => {}
    const seen: string[] = []
    const stop = createConnectLogFollower(
      {
        get: () => entries,
        subscribe: (_hostId, listener) => {
          notify = listener
          return () => {}
        }
      },
      'host-1',
      {
        trigger: (trigger) => seen.push(`trigger:${trigger}`),
        failure: (reason) => seen.push(`failure:${reason}`),
        painted: () => seen.push('painted')
      }
    )
    entries.push(
      { id: 'a', ts: 2, level: 'info', message: 'Network changed', code: 'network-changed' },
      { id: 'b', ts: 3, level: 'warn', message: 'x', code: 'handshake-timeout' },
      {
        id: 'c',
        ts: 4,
        level: 'success',
        message: 'Web shell: page painted',
        code: 'web-shell-page'
      }
    )
    notify()
    notify()
    stop()
    expect(seen).toEqual(['trigger:network-change', 'failure:handshake-timeout', 'painted'])
  })
})
