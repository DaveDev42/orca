import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { MOBILE_PUSH_APP_ID_MAX_CHARS } from '../../../shared/notifications/mobile-push-contract'

const OFFICIAL_PUSH_GATEWAY_ORIGIN = 'https://push.onorca.dev'

export type PushGatewayRouting = {
  /** The default gateway; every registration that is not claimed by the self-hosted one lives here. */
  officialOrigin: string
  /** Second gateway for the phone apps listed in ORCA_PUSH_GATEWAY_APP_IDS; null when not configured. */
  selfHosted: { origin: string; appIds: ReadonlySet<string> } | null
}

function parseAppIds(value: string | undefined): Set<string> {
  const ids = new Set<string>()
  for (const part of (value ?? '').split(/[\s,]+/)) {
    if (part.length > 0 && part.length <= MOBILE_PUSH_APP_ID_MAX_CHARS) {
      ids.add(part)
    }
  }
  return ids
}

/**
 * ORCA_PUSH_GATEWAY_URL alone replaces the default gateway (the original single-gateway behavior).
 * With ORCA_PUSH_GATEWAY_APP_IDS also set it is additive: the default gateway stays official and
 * only the listed app ids go to the URL.
 */
export function resolvePushGatewayRouting(
  env: NodeJS.ProcessEnv,
  packaged: boolean
): PushGatewayRouting {
  const configured = cleanCloudServiceOrigin(env.ORCA_PUSH_GATEWAY_URL, !packaged)
  const appIds = parseAppIds(env.ORCA_PUSH_GATEWAY_APP_IDS)
  if (configured && appIds.size > 0) {
    return {
      officialOrigin: OFFICIAL_PUSH_GATEWAY_ORIGIN,
      selfHosted: { origin: configured, appIds }
    }
  }
  return {
    officialOrigin: configured ?? OFFICIAL_PUSH_GATEWAY_ORIGIN,
    selfHosted: null
  }
}

/** The default gateway origin (host-key sign-in config reads this). */
export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string {
  return resolvePushGatewayRouting(env, packaged).officialOrigin
}
