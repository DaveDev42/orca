import Constants from 'expo-constants'
import { Platform } from 'react-native'
import { MOBILE_PUSH_APP_ID_MAX_CHARS } from '../../../../src/shared/notifications/mobile-push-contract'

/**
 * Bundle id of this build. A host with a second push gateway uses it to pick the gateway whose
 * APNs key can reach this app; hosts without one ignore it.
 */
export function mobilePushAppId(): string | undefined {
  const config = Constants.expoConfig
  const id = Platform.OS === 'ios' ? config?.ios?.bundleIdentifier : config?.android?.package
  return typeof id === 'string' && id.length > 0 && id.length <= MOBILE_PUSH_APP_ID_MAX_CHARS
    ? id
    : undefined
}
