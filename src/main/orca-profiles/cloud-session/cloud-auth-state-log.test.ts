import { describe, expect, it } from 'vitest'
import { OrcaCloudRequestError } from '../cloud-auth/profile-cloud-client'
import { AmbiguousRefreshReplayBlockedError } from './profile-cloud-refresh-replay-guard'
import { cloudAuthFailureNote, cloudAuthStateLine, noSessionReason } from './cloud-auth-state-log'

describe('cloudAuthFailureNote', () => {
  it('keeps the server error code and the HTTP status', () => {
    expect(cloudAuthFailureNote(new OrcaCloudRequestError(401, 'invalid_refresh_token'))).toEqual({
      state: 'refresh-failed',
      reason: 'invalid_refresh_token',
      http: 401
    })
  })

  it('falls back to the status when the code is missing or not a plain enum', () => {
    expect(cloudAuthFailureNote(new OrcaCloudRequestError(503))).toEqual({
      state: 'refresh-failed',
      reason: 'http_503',
      http: 503
    })
    expect(
      cloudAuthFailureNote(new OrcaCloudRequestError(400, 'user someone@example.com not found'))
    ).toEqual({ state: 'refresh-failed', reason: 'http_400', http: 400 })
  })

  it('names replay blocks, timeouts and stale sessions', () => {
    expect(cloudAuthFailureNote(new AmbiguousRefreshReplayBlockedError()).reason).toBe(
      'replay_blocked'
    )
    const timeout = new Error('The operation timed out')
    timeout.name = 'TimeoutError'
    expect(cloudAuthFailureNote(timeout).reason).toBe('timeout')
    expect(cloudAuthFailureNote(new Error('stale_cloud_session_mutation')).reason).toBe(
      'stale_session'
    )
  })

  it('keeps network error codes but never the message text', () => {
    expect(cloudAuthFailureNote(new Error('net::ERR_INTERNET_DISCONNECTED')).reason).toBe(
      'err_internet_disconnected'
    )
    const fetchFailed = new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })
    expect(cloudAuthFailureNote(fetchFailed).reason).toBe('enotfound')
    expect(cloudAuthFailureNote(new Error('connect to https://host/x?t=abc failed')).reason).toBe(
      'network_or_unknown'
    )
    expect(cloudAuthFailureNote('boom').reason).toBe('unknown')
  })
})

describe('cloudAuthStateLine', () => {
  it('writes the first state and every change', () => {
    expect(cloudAuthStateLine(null, { state: 'signed-in', reason: 'relay_entitled' })).toBe(
      '[orca-cloud] account signed-in reason=relay_entitled'
    )
    expect(
      cloudAuthStateLine(
        { state: 'signed-in', reason: 'relay_entitled' },
        { state: 'refresh-failed', reason: 'http_503', http: 503 }
      )
    ).toBe('[orca-cloud] account refresh-failed reason=http_503 http=503')
  })

  it('stays quiet when nothing changed', () => {
    const note = { state: 'signed-out', reason: 'no_session_missing' } as const
    expect(cloudAuthStateLine(note, { ...note })).toBeNull()
  })

  it('does not repeat an expiry as a sign-out', () => {
    expect(
      cloudAuthStateLine(
        { state: 'session-expired', reason: 'invalid_refresh_token', http: 401 },
        { state: 'signed-out', reason: 'no_session_missing' }
      )
    ).toBeNull()
  })
})

describe('noSessionReason', () => {
  it('names each way a session can be unusable', () => {
    expect(noSessionReason('missing')).toBe('no_session_missing')
    expect(noSessionReason('decrypt-failed')).toBe('no_session_decrypt_failed')
    expect(noSessionReason('unreadable')).toBe('no_session_read_failed')
    expect(noSessionReason('other-account')).toBe('no_session_other_account')
    expect(noSessionReason('refresh-rejected')).toBe('no_session_refresh_rejected')
    expect(noSessionReason(undefined)).toBe('no_session')
  })

  it('writes the reason into the sign-out line', () => {
    expect(
      cloudAuthStateLine(
        { state: 'signed-in', reason: 'relay_entitled' },
        { state: 'signed-out', reason: noSessionReason('decrypt-failed') }
      )
    ).toBe('[orca-cloud] account signed-out reason=no_session_decrypt_failed')
  })
})
