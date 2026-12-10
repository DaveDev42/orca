import type { OrcaCloudAuthConfig } from '../../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  ensureActiveOrcaProfile,
  type ActiveOrcaProfileState
} from '../../../orca-profiles/profile-index-store'
import {
  readFreshOrcaCloudSession,
  refreshAfterRejectedAccessToken,
  type FreshCloudSessionResult
} from '../../../orca-profiles/cloud-session/profile-cloud-session-refresh'
import type { RelayAuthContext } from './relay-auth-identity'
import {
  cloudAuthFailureNote,
  noSessionReason,
  noteCloudAuthState
} from '../../../orca-profiles/cloud-session/cloud-auth-state-log'
// Fork: the relay service takes the status log through this import to stay inside its line budget.
export { logRelayStatus } from './relay-status-log'

async function readUsableSession(
  authConfig: OrcaCloudAuthConfig,
  active: ActiveOrcaProfileState,
  userDataPath: string,
  rejectedAccessToken: string | undefined
): Promise<FreshCloudSessionResult> {
  const session = await readFreshOrcaCloudSession(authConfig, active, userDataPath)
  if (session.status !== 'found' || session.session.accessToken !== rejectedAccessToken) {
    return session
  }
  // The local clock may call an expired token fresh; the server's 401 outranks it.
  const refreshed = await refreshAfterRejectedAccessToken(
    authConfig,
    active,
    userDataPath,
    session.session
  )
  return refreshed.status === 'skipped' ? session : refreshed
}

export async function readRelayAuthContext(
  authConfig: OrcaCloudAuthConfig,
  userDataPath: string,
  rejectedAccessToken?: string
): Promise<RelayAuthContext | null> {
  const active = ensureActiveOrcaProfile(userDataPath)
  // Fork: each outcome feeds the account-state log, which writes a line only on a change.
  if (!active.profile.cloud) {
    noteCloudAuthState({ state: 'signed-out', reason: 'not_linked' })
    return null
  }
  const session = await readUsableSession(
    authConfig,
    active,
    userDataPath,
    rejectedAccessToken
  ).catch((error: unknown) => {
    noteCloudAuthState(cloudAuthFailureNote(error))
    throw error
  })
  if (session.status !== 'found') {
    noteCloudAuthState({ state: 'signed-out', reason: noSessionReason(session.unusable) })
    return null
  }
  // Refresh/org selection can change linkage; derive identity from post-refresh profile state.
  const refreshed = ensureActiveOrcaProfile(userDataPath)
  const cloud = refreshed.profile.cloud
  if (!cloud || refreshed.profile.id !== active.profile.id) {
    noteCloudAuthState({ state: 'signed-out', reason: 'profile_changed' })
    return null
  }
  const relayEntitled = session.session.capabilities.flags['relay.use'] === true
  noteCloudAuthState({
    state: 'signed-in',
    reason: relayEntitled ? 'relay_entitled' : 'relay_not_entitled'
  })
  return {
    identity: {
      userId: cloud.userId,
      profileId: cloud.cloudProfileId,
      organizationId: cloud.activeOrgId ?? ''
    },
    accessToken: session.session.accessToken,
    relayEntitled
  }
}
