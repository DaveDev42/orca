import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_REAPER_WINDOW_MS,
  FRESH_RACE_MIN_INTERVAL_MS,
  isFreshRaceSuperseded,
  isLongAbsence,
  MobileFreshDialRace,
  type FreshDialRaceDependencies
} from './mobile-endpoint-fresh-dial-race'
import {
  createStableLogicalRpcClient,
  type StableLogicalRpcClient
} from './stable-logical-rpc-client'
import { RELAY_FOREGROUND_HEDGE_MS } from '../relay/mobile-relay-background-grace'
import { FakeSession } from './mobile-endpoint-supervisor-test-fakes'
import { defaultCancelTimer, defaultScheduleTimer } from '../../platform/timer-scheduler'
import type { ConnectionState } from './connection-state'
import type { ConnectRaceNote } from '../../diagnostics/connect-trace/connect-trace-notes'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

// A physical session whose authenticated inbound frames the test controls, like the direct and Relay clients.
class InboundSession extends FakeSession {
  lastInboundAt: number | null = 1_000
  private readonly inbound = new Set<() => void>()
  getLastInboundAt = () => this.lastInboundAt
  onInbound = (listener: () => void) => {
    this.inbound.add(listener)
    return () => this.inbound.delete(listener)
  }
  hear(at: number): void {
    this.lastInboundAt = at
    this.inbound.forEach((listener) => listener())
  }
}

type Harness = {
  logical: StableLogicalRpcClient
  old: InboundSession
  fresh: InboundSession[]
  relays: InboundSession[]
  notes: ConnectRaceNote[]
  race: MobileFreshDialRace
  active: { value: boolean }
  raceRelay: ReturnType<typeof vi.fn>
}

function harness(
  path: 'lan' | 'tailscale' | 'relay',
  options: { oldState?: ConnectionState; relayFails?: boolean; directFails?: boolean } = {}
): Harness {
  const old = new InboundSession(options.oldState ?? 'connected')
  const logical = createStableLogicalRpcClient(old, path)
  const fresh: InboundSession[] = []
  const relays: InboundSession[] = []
  const notes: ConnectRaceNote[] = []
  const active = { value: true }
  const raceRelay = vi.fn(async (inboundBefore: number, generation: number) => {
    const superseded = () => isFreshRaceSuperseded(logical, inboundBefore, generation)
    const session = new InboundSession('connecting')
    relays.push(session)
    if (options.relayFails) {
      setTimeout(() => session.publishState('disconnected'), 3_000)
    }
    await logical.migrateTo(session, 'relay', 30_000, superseded).catch(() => {})
  })
  const deps: FreshDialRaceDependencies = {
    logical,
    setTimer: defaultScheduleTimer,
    clearTimer: defaultCancelTimer,
    now: Date.now,
    isActive: () => active.value,
    directUnavailable: () => false,
    directPath: () => (path === 'relay' ? 'lan' : path),
    openDirect: () => {
      const session = new InboundSession('connecting')
      fresh.push(session)
      if (options.directFails) {
        setTimeout(() => session.publishState('disconnected'), 1_000)
      }
      return session
    },
    raceRelay,
    note: (note) => notes.push(note)
  }
  return {
    logical,
    old,
    fresh,
    relays,
    notes,
    race: new MobileFreshDialRace(deps),
    active,
    raceRelay
  }
}

describe('fresh dial race', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('treats only stays at least as long as the desktop reaper window as long', () => {
    expect(isLongAbsence(null)).toBe(false)
    expect(isLongAbsence(DESKTOP_REAPER_WINDOW_MS - 1)).toBe(false)
    expect(isLongAbsence(DESKTOP_REAPER_WINDOW_MS)).toBe(true)
  })

  it('on a long resume dials direct and Relay at once; the first to authenticate wins and the rest close', async () => {
    const h = harness('tailscale')
    expect(h.race.start('long-resume')).toBe(true)
    // Both legs start at t=0, before the old socket's probe could time out.
    expect(h.fresh).toHaveLength(1)
    expect(h.raceRelay).toHaveBeenCalledTimes(1)
    expect(h.notes).toEqual(['start'])

    await vi.advanceTimersByTimeAsync(1_200)
    h.fresh[0]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(0)

    expect(h.logical.getGeneration()).toBe(2)
    expect(h.logical.getActivePath()).toBe('tailscale')
    expect(h.old.close).toHaveBeenCalled()
    expect(h.notes).toEqual(['start', 'fresh'])
    // The Relay leg withdraws when it later authenticates: the generation moved.
    h.relays[0]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.relays[0]!.close).toHaveBeenCalled()
    expect(h.logical.getActivePath()).toBe('tailscale')
    expect(h.race.isRunning()).toBe(false)
  })

  it('lets Relay win a long resume when direct cannot be reached', async () => {
    const h = harness('tailscale', { directFails: true })
    h.race.start('long-resume')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.fresh[0]!.close).toHaveBeenCalled()
    expect(h.notes).toEqual(['start'])
    h.relays[0]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.logical.getActivePath()).toBe('relay')
    expect(h.notes).toEqual(['start', 'fresh'])
  })

  it('on a network move keeps the old socket when it answers first and closes the fresh dial', async () => {
    const h = harness('lan')
    h.race.start('network-change')
    // No Relay leg for a network move on direct.
    expect(h.raceRelay).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    h.old.hear(2_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notes).toEqual(['start', 'old'])
    expect(h.fresh[0]!.close).toHaveBeenCalled()
    // A fresh session that authenticates after losing never cuts over.
    h.fresh[0]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.logical.getGeneration()).toBe(1)
    expect(h.old.close).not.toHaveBeenCalled()
  })

  it('on a network move on Relay waits out the 750 ms hedge, and dials only if Relay stayed silent', async () => {
    const quiet = harness('relay')
    quiet.race.start('network-change')
    await vi.advanceTimersByTimeAsync(RELAY_FOREGROUND_HEDGE_MS - 1)
    expect(quiet.raceRelay).not.toHaveBeenCalled()
    expect(quiet.notes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(quiet.raceRelay).toHaveBeenCalledTimes(1)
    expect(quiet.notes).toEqual(['start'])

    const answers = harness('relay')
    answers.race.start('network-change')
    await vi.advanceTimersByTimeAsync(200)
    answers.old.hear(2_000)
    await vi.advanceTimersByTimeAsync(RELAY_FOREGROUND_HEDGE_MS)
    expect(answers.raceRelay).not.toHaveBeenCalled()
    // No dial started, so the trace sees no race at all.
    expect(answers.notes).toEqual([])
    expect(answers.race.isRunning()).toBe(false)
  })

  it('reports failed when every fresh leg failed and the old socket never answered', async () => {
    const h = harness('lan', { directFails: true, relayFails: true })
    h.race.start('long-resume')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(h.notes).toEqual(['start', 'failed'])
    expect(h.logical.getGeneration()).toBe(1)
    expect(h.race.isRunning()).toBe(false)
  })

  it('leaves a long resume on Relay to the upstream hedge', () => {
    const h = harness('relay')
    expect(h.race.start('long-resume')).toBe(false)
    expect(h.raceRelay).not.toHaveBeenCalled()
  })

  it('does not race a socket that already dropped, one it cannot hear from, or while inactive', () => {
    const dropped = harness('lan', { oldState: 'reconnecting' })
    expect(dropped.race.start('network-change')).toBe(false)

    const untracked = harness('lan')
    untracked.old.lastInboundAt = null
    expect(untracked.race.start('network-change')).toBe(false)

    const inactive = harness('lan')
    inactive.active.value = false
    expect(inactive.race.start('long-resume')).toBe(false)

    for (const h of [dropped, untracked, inactive]) {
      expect(h.fresh).toHaveLength(0)
      expect(h.raceRelay).not.toHaveBeenCalled()
    }
  })

  it('runs one race at a time and not again within the minimum interval', async () => {
    const h = harness('lan')
    expect(h.race.start('network-change')).toBe(true)
    expect(h.race.start('network-change')).toBe(false)
    h.old.hear(2_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.race.isRunning()).toBe(false)
    expect(h.race.start('network-change')).toBe(false)
    await vi.advanceTimersByTimeAsync(FRESH_RACE_MIN_INTERVAL_MS)
    expect(h.race.start('network-change')).toBe(true)
    expect(h.fresh).toHaveLength(2)
  })

  it('withdraws on cancel: a fresh session that authenticates afterwards is closed, not adopted', async () => {
    const h = harness('lan')
    h.race.start('network-change')
    h.race.cancel()
    h.fresh[0]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.fresh[0]!.close).toHaveBeenCalled()
    expect(h.logical.getGeneration()).toBe(1)
    expect(h.notes).toEqual(['start'])
  })
})
