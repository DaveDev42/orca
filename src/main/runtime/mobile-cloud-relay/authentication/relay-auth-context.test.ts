import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaCloudAuthConfig } from '../../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { readRelayAuthContext } from './relay-auth-context'

const mocks = vi.hoisted(() => ({
  writeForkLogLine: vi.fn(),
  readFreshOrcaCloudSession: vi.fn(),
  refreshAfterRejectedAccessToken: vi.fn()
}))

vi.mock('../../../observability/fork-log-line', () => ({
  writeForkLogLine: mocks.writeForkLogLine
}))
vi.mock('../../../orca-profiles/profile-index-store', () => ({
  ensureActiveOrcaProfile: () => ({ profile: { id: 'profile', cloud: { userId: 'user-a' } } })
}))
vi.mock('../../../orca-profiles/cloud-session/profile-cloud-session-refresh', () => ({
  readFreshOrcaCloudSession: mocks.readFreshOrcaCloudSession,
  refreshAfterRejectedAccessToken: mocks.refreshAfterRejectedAccessToken
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked session read never touches the config.
const config = {} as OrcaCloudAuthConfig

function loggedLines(): string[] {
  return mocks.writeForkLogLine.mock.calls.map((call) => String(call[1]))
}

describe('readRelayAuthContext sign-out reasons', () => {
  beforeEach(() => {
    mocks.writeForkLogLine.mockClear()
  })

  it.each([
    ['missing', 'no_session_missing'],
    ['decrypt-failed', 'no_session_decrypt_failed'],
    ['unreadable', 'no_session_read_failed'],
    ['other-account', 'no_session_other_account'],
    ['refresh-rejected', 'no_session_refresh_rejected']
  ] as const)('names why the stored session is unusable (%s)', async (unusable, reason) => {
    mocks.readFreshOrcaCloudSession.mockResolvedValue({ status: 'reconnect-required', unusable })
    await expect(readRelayAuthContext(config, '/user-data')).resolves.toBeNull()
    expect(loggedLines()).toEqual([`[orca-cloud] account signed-out reason=${reason}`])
    expect(mocks.writeForkLogLine.mock.calls[0]?.[2]).toEqual({
      state: 'signed-out',
      reason,
      http: null
    })
  })
  it('logs a refresh that fails after the relay rejected the access token', async () => {
    mocks.readFreshOrcaCloudSession.mockResolvedValue({
      status: 'found',
      session: { accessToken: 'rejected' }
    })
    mocks.refreshAfterRejectedAccessToken.mockRejectedValue(new Error('net::ERR_TIMED_OUT'))
    await expect(readRelayAuthContext(config, '/user-data', 'rejected')).rejects.toThrow()
    expect(loggedLines()).toEqual(['[orca-cloud] account refresh-failed reason=err_timed_out'])
  })
})
