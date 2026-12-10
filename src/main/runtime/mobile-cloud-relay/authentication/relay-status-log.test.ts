import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoordinatedRelayBroker, RelayReadiness } from './relay-coordinated-broker'
import {
  hasPairedRelayPhones,
  logRelayStatus,
  noteRelayStartupFailure,
  relayStatusLine,
  relayStatusNote,
  relayWaitsForSignIn,
  type RelayStatusNote
} from './relay-status-log'
import { deriveRelayHostId } from '../director/relay-http-client'

const { writeForkLogLine } = vi.hoisted(() => ({ writeForkLogLine: vi.fn() }))
vi.mock('../../../observability/fork-log-line', () => ({ writeForkLogLine }))

const broker: CoordinatedRelayBroker = { closeNow: () => {} }

describe('relayStatusNote', () => {
  it('reads the reason and the seconds to the scheduled retry', () => {
    expect(
      relayStatusNote('offline', { ready: false, reason: 'network', retryAt: 31_400 }, 1_000)
    ).toEqual({ status: 'offline', reason: 'network', retryInSeconds: 30 })
  })

  it('has no retry when none is scheduled, and no reason when ready', () => {
    expect(
      relayStatusNote('offline', { ready: false, reason: 'signed_out', retryAt: null }, 0)
    ).toEqual({ status: 'offline', reason: 'signed_out', retryInSeconds: null })
    expect(relayStatusNote('registered', { ready: true, broker }, 0)).toEqual({
      status: 'registered',
      reason: null,
      retryInSeconds: null
    })
  })
})

describe('relayStatusLine', () => {
  const signedOut: RelayStatusNote = {
    status: 'offline',
    reason: 'signed_out',
    retryInSeconds: null
  }
  const network: RelayStatusNote = { status: 'offline', reason: 'network', retryInSeconds: 5 }

  it('says why the relay went offline and whether it will retry', () => {
    expect(relayStatusLine(null, signedOut)).toBe(
      '[relay] offline reason=signed_out, no retry scheduled'
    )
    expect(relayStatusLine(null, network)).toBe('[relay] offline reason=network, retry in 5s')
  })

  it('stays quiet for repeated retries with the same reason', () => {
    expect(relayStatusLine(network, { ...network, retryInSeconds: 40 })).toBeNull()
  })

  it('writes when the reason changes or the retries stop', () => {
    expect(relayStatusLine(network, { ...network, reason: 'director_token_exchange_401' })).toBe(
      '[relay] offline reason=director_token_exchange_401, retry in 5s'
    )
    expect(relayStatusLine(network, { ...network, retryInSeconds: null })).toBe(
      '[relay] offline reason=network, no retry scheduled'
    )
  })

  it('notes the return after an offline spell only', () => {
    const registered: RelayStatusNote = { status: 'registered', reason: null, retryInSeconds: null }
    expect(relayStatusLine(signedOut, registered)).toBe('[relay] registered again')
    expect(relayStatusLine(null, registered)).toBeNull()
    expect(relayStatusLine(signedOut, { ...registered, status: 'standby' })).toBeNull()
  })
})

const binding = (relayHostId: string, inviteExpiresAt?: number) => ({
  relayHostId,
  relayDeviceId: 'relay-device',
  ownerIdentityKey: 'owner',
  ...(inviteExpiresAt === undefined ? {} : { inviteExpiresAt })
})

describe('relayWaitsForSignIn', () => {
  const signedOut: RelayStatusNote = {
    status: 'offline',
    reason: 'signed_out',
    retryInSeconds: null
  }

  it('holds only for a signed-out relay with no retry and paired Relay phones', () => {
    expect(relayWaitsForSignIn(signedOut, true)).toBe(true)
    expect(relayWaitsForSignIn(signedOut, false)).toBe(false)
    expect(relayWaitsForSignIn({ ...signedOut, retryInSeconds: 5 }, true)).toBe(false)
    expect(relayWaitsForSignIn({ ...signedOut, reason: 'network' }, true)).toBe(false)
    expect(relayWaitsForSignIn({ ...signedOut, status: 'standby' }, true)).toBe(false)
  })
})

describe('hasPairedRelayPhones', () => {
  it('counts finished Relay pairings of phones to this host only', () => {
    expect(hasPairedRelayPhones([{ scope: 'mobile', relayBinding: binding('host') }], 'host')).toBe(
      true
    )
    expect(hasPairedRelayPhones([{ scope: 'mobile' }], 'host')).toBe(false)
    expect(
      hasPairedRelayPhones([{ scope: 'mobile', relayBinding: binding('other') }], 'host')
    ).toBe(false)
    expect(
      hasPairedRelayPhones([{ scope: 'mobile', relayBinding: binding('host', 1_000) }], 'host')
    ).toBe(false)
    expect(
      hasPairedRelayPhones([{ scope: 'runtime', relayBinding: binding('host') }], 'host')
    ).toBe(false)
  })
})

describe('logRelayStatus', () => {
  const publicKey = new Uint8Array([1, 2, 3])
  const hostId = deriveRelayHostId(publicKey)
  let devices: { scope: string; relayBinding?: ReturnType<typeof binding> }[]
  let readiness: RelayReadiness
  const runtimeRpc = {
    getDeviceRegistry: () => ({ listDevices: () => devices }),
    getE2EEKeypair: () => ({ publicKey })
  }

  beforeEach(() => {
    writeForkLogLine.mockClear()
    devices = [{ scope: 'mobile', relayBinding: binding(hostId) }]
    readiness = { ready: false, reason: 'signed_out', retryAt: null }
  })

  it('publishes again with the flag once the signed-out state settles, and clears it on recovery', async () => {
    const publish = vi.fn()
    const onStatus = logRelayStatus({ onStatus: publish, runtimeRpc }, () => readiness)
    onStatus('offline')
    expect(publish).toHaveBeenLastCalledWith('offline', undefined, undefined, undefined, false)
    await Promise.resolve()
    expect(publish).toHaveBeenCalledTimes(2)
    expect(publish).toHaveBeenLastCalledWith('offline', undefined, undefined, undefined, true)
    expect(writeForkLogLine).toHaveBeenCalledWith(
      'fork.relay.status',
      '[relay] offline reason=signed_out, no retry scheduled',
      expect.anything()
    )

    // Upstream's offline reason goes through beside the flag.
    onStatus('offline', undefined, undefined, 'signed_out')
    expect(publish).toHaveBeenLastCalledWith('offline', undefined, undefined, 'signed_out', true)
    await Promise.resolve()
    expect(publish).toHaveBeenCalledTimes(3)

    readiness = { ready: true, broker }
    onStatus('connecting')
    expect(publish).toHaveBeenLastCalledWith('connecting', undefined, undefined, undefined, false)
    onStatus('registered', 'wss://cell')
    await Promise.resolve()
    expect(publish).toHaveBeenCalledTimes(5)
    expect(publish).toHaveBeenLastCalledWith(
      'registered',
      'wss://cell',
      undefined,
      undefined,
      false
    )
  })

  it('stays clear without paired Relay phones or when only the newer publish may republish', async () => {
    devices = [{ scope: 'mobile' }]
    const publish = vi.fn()
    const onStatus = logRelayStatus({ onStatus: publish, runtimeRpc }, () => readiness)
    onStatus('offline')
    await Promise.resolve()
    expect(publish).toHaveBeenCalledTimes(1)

    devices = [{ scope: 'mobile', relayBinding: binding(hostId) }]
    onStatus('offline')
    onStatus('offline')
    await Promise.resolve()
    await Promise.resolve()
    // Two publishes, then one republish from the newer call's check.
    expect(publish).toHaveBeenCalledTimes(4)
    expect(publish).toHaveBeenLastCalledWith('offline', undefined, undefined, undefined, true)
  })
})

describe('noteRelayStartupFailure', () => {
  it('writes an enum reason once per distinct reason and never free text', () => {
    writeForkLogLine.mockClear()
    noteRelayStartupFailure(new Error('mobile_runtime_not_ready'))
    noteRelayStartupFailure(new Error('mobile_runtime_not_ready'))
    noteRelayStartupFailure(new Error('could not read /Users/someone/key'))
    expect(writeForkLogLine.mock.calls.map((call) => call[1])).toEqual([
      '[relay] startup failed reason=mobile_runtime_not_ready',
      '[relay] startup failed reason=unknown'
    ])
  })
})
