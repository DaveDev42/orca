import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FastReconnectSupervisor } from './mobile-endpoint-fast-reconnect-supervisor'
import { DESKTOP_REAPER_WINDOW_MS } from './mobile-endpoint-fresh-dial-race'
import { RELAY_FOREGROUND_HEDGE_MS } from '../relay/mobile-relay-background-grace'
import {
  FakeLogicalClient,
  FakeRelaySession,
  FakeSession,
  dependencies,
  host,
  relay
} from './mobile-endpoint-supervisor-test-fakes'
import type { MobileConnectionPath } from './stable-logical-rpc-client'

vi.mock('../../host-credentials/pairing-keychain', () => ({
  deletePairingKeychainItem: vi.fn(),
  readPairingKeychainItem: vi.fn(),
  writePairingKeychainItem: vi.fn()
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

class InboundLogicalClient extends FakeLogicalClient {
  lastInboundAt: number | null = 1_000
  getLastInboundAt = () => this.lastInboundAt
  onInbound = () => () => {}
}

async function setup(path: MobileConnectionPath) {
  const logical = new InboundLogicalClient('connected', path)
  logical.migrateTo.mockImplementation(() => new Promise<void>(() => {}))
  // Dials that never settle: the test only asks which dials start and when.
  const openDirect = vi.fn(() => new FakeSession('connecting'))
  const openRelay = vi.fn(() => new FakeRelaySession('connecting'))
  const supervisor = new FastReconnectSupervisor(
    logical,
    host.id,
    relay,
    dependencies({
      openDirect,
      openRelay,
      directPath: path === 'relay' ? 'lan' : path
    })
  )
  // The lifecycle holds a host whose screen is open; an unheld one pauses Relay retries.
  supervisor.setHeld(true)
  await supervisor.start()
  // Return probes and grace timers dial on their own schedules; count only what the resume adds.
  await vi.advanceTimersByTimeAsync(0)
  openDirect.mockClear()
  openRelay.mockClear()
  return { logical, openDirect, openRelay, supervisor }
}

async function awayFor(supervisor: FastReconnectSupervisor, ms: number): Promise<void> {
  supervisor.setForeground(false)
  await vi.advanceTimersByTimeAsync(ms)
  supervisor.setForeground(true, true)
}

describe('supervisor fresh dial race triggers', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps a short absence on the upstream path: no fresh direct dial, no Relay dial at t=0', async () => {
    const { logical, openDirect, openRelay, supervisor } = await setup('tailscale')
    try {
      await awayFor(supervisor, DESKTOP_REAPER_WINDOW_MS - 1_000)
      await vi.advanceTimersByTimeAsync(10)
      expect(openDirect).not.toHaveBeenCalled()
      expect(openRelay).not.toHaveBeenCalled()
      expect(logical.migrateTo).not.toHaveBeenCalled()
    } finally {
      supervisor.stop()
    }
  })

  it('after a stay past the reaper window dials direct and Relay at once', async () => {
    const { logical, openDirect, openRelay, supervisor } = await setup('tailscale')
    try {
      await awayFor(supervisor, DESKTOP_REAPER_WINDOW_MS)
      await vi.advanceTimersByTimeAsync(10)
      expect(openDirect).toHaveBeenCalledTimes(1)
      expect(openRelay).toHaveBeenCalledTimes(1)
      expect(logical.migrateTo.mock.calls.map((call) => call[1])).toEqual(
        expect.arrayContaining(['tailscale'])
      )
    } finally {
      supervisor.stop()
    }
  })

  it('on Relay keeps the upstream hedge: delayed after a short absence, at once past the grace', async () => {
    for (const { away, dialsAtOnce } of [
      { away: 5_000, dialsAtOnce: 0 },
      { away: DESKTOP_REAPER_WINDOW_MS + 15_000, dialsAtOnce: 1 }
    ]) {
      const { openRelay, supervisor } = await setup('relay')
      try {
        // Model an OS suspension that kept the retained Relay past its grace: the timer never fired.
        supervisor.setForeground(false)
        vi.setSystemTime(Date.now() + away)
        supervisor.setForeground(true, true)
        await vi.advanceTimersByTimeAsync(10)
        expect(openRelay).toHaveBeenCalledTimes(dialsAtOnce)
        await vi.advanceTimersByTimeAsync(RELAY_FOREGROUND_HEDGE_MS)
        expect(openRelay).toHaveBeenCalledTimes(1)
      } finally {
        supervisor.stop()
      }
    }
  })

  it('on Relay leaves a network move to the upstream hedge: one replacement once Relay stayed silent', async () => {
    const { openRelay, supervisor } = await setup('relay')
    try {
      supervisor.nudge('network-change')
      await vi.advanceTimersByTimeAsync(RELAY_FOREGROUND_HEDGE_MS - 10)
      expect(openRelay).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(20)
      expect(openRelay).toHaveBeenCalledTimes(1)
    } finally {
      supervisor.stop()
    }
  })

  it('races a fresh direct dial on a network move in the foreground, but not in the background', async () => {
    const foreground = await setup('lan')
    try {
      foreground.supervisor.nudge('network-change')
      await vi.advanceTimersByTimeAsync(10)
      expect(foreground.openDirect).toHaveBeenCalledTimes(1)
      expect(foreground.openRelay).not.toHaveBeenCalled()
    } finally {
      foreground.supervisor.stop()
    }

    const background = await setup('lan')
    try {
      background.supervisor.setForeground(false)
      background.supervisor.nudge('network-change')
      await vi.advanceTimersByTimeAsync(10)
      expect(background.openDirect).not.toHaveBeenCalled()
      expect(background.openRelay).not.toHaveBeenCalled()
    } finally {
      background.supervisor.stop()
    }
  })

  it('does not race on an app-resume nudge or a return from a peek that never reached the background', async () => {
    const { openDirect, openRelay, supervisor } = await setup('tailscale')
    try {
      supervisor.setForeground(false)
      await vi.advanceTimersByTimeAsync(DESKTOP_REAPER_WINDOW_MS)
      supervisor.setForeground(true, false)
      supervisor.nudge('app-resume')
      await vi.advanceTimersByTimeAsync(10)
      expect(openDirect).not.toHaveBeenCalled()
      expect(openRelay).not.toHaveBeenCalled()
    } finally {
      supervisor.stop()
    }
  })
})
