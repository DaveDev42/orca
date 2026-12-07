import { describe, expect, it } from 'vitest'
import type { CoordinatedRelayBroker } from './relay-auth-coordinator'
import { relayStatusLine, relayStatusNote, type RelayStatusNote } from './relay-status-log'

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
