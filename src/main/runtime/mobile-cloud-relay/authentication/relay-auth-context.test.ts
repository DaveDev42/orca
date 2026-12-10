import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaCloudAuthConfig } from '../../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { readRelayAuthContext } from './relay-auth-context'

const mocks = vi.hoisted(() => ({
  writeTraceLogLine: vi.fn(),
  readFreshOrcaCloudSession: vi.fn()
}))

vi.mock('../../../observability/trace-log-line', () => ({
  writeTraceLogLine: mocks.writeTraceLogLine
}))
vi.mock('../../../orca-profiles/profile-index-store', () => ({
  ensureActiveOrcaProfile: () => ({ profile: { id: 'profile', cloud: { userId: 'user-a' } } })
}))
vi.mock('../../../orca-profiles/cloud-session/profile-cloud-session-refresh', () => ({
  readFreshOrcaCloudSession: mocks.readFreshOrcaCloudSession
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked session read never touches the config.
const config = {} as OrcaCloudAuthConfig

function loggedLines(): string[] {
  return mocks.writeTraceLogLine.mock.calls.map((call) => String(call[1]))
}

describe('readRelayAuthContext sign-out reasons', () => {
  beforeEach(() => {
    mocks.writeTraceLogLine.mockClear()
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
    expect(mocks.writeTraceLogLine.mock.calls[0]?.[2]).toEqual({
      state: 'signed-out',
      reason,
      http: null
    })
  })
})
