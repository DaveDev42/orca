import { ExternalLink, Globe, Smartphone, type LucideIcon } from 'lucide-react-native'
import { openExternalLink } from '../../platform/external-links/external-link'
import type { Translate } from '../../i18n/mobile-i18n'
import type { MobileLinkOpenMode } from '../../storage/preferences'
import { isHostOnlyUrl, isWebLinkUrl } from './host-only-url'

/** What a target may depend on when it decides whether it can open a link right now. */
export type LinkOpenEnvironment = {
  /** Opens a link as a browser tab on the connected host; absent when no such tab can open. */
  openOnHost: ((url: string) => void) | undefined
  /** True only when the app is known to run on the machine that printed the link. */
  sameMachine: boolean
  /** Fork only: the connected host's runtime capabilities, for targets that need a newer host. */
  hostCapabilities?: readonly string[]
  /** Fork only: the connected environment's desktop pins its browser identity (Toss), which WebKit can't match. */
  hostPinsBrowserIdentity?: boolean
  /** Fork only: opens a link in an in-app web view whose traffic runs through the host tunnel. */
  openOnDeviceProxied?: (url: string) => void
}

/** Advertised by a host that accepts a phone as the client that renders a browser tab. No host sends it yet. */
export const BROWSER_MOBILE_CLIENT_HOST_CAPABILITY = 'browser.client-host.mobile.v1'

/** One place a web link can open. Register more by adding an entry to LINK_OPEN_TARGETS. */
export type LinkOpenTarget = {
  id: string
  /** Written with literal i18n keys so the localization audit can see them. */
  label: (t: Translate) => string
  icon: LucideIcon
  isAvailable: (url: string, env: LinkOpenEnvironment) => boolean
  open: (url: string, env: LinkOpenEnvironment) => void
}

const hostTarget: LinkOpenTarget = {
  id: 'host',
  label: (t) => t('session.linkActionSheet.openInOrca', 'Open in Orca browser'),
  icon: Globe,
  isAvailable: (_url, env) => env.openOnHost !== undefined,
  open: (url, env) => env.openOnHost?.(url)
}

const systemTarget: LinkOpenTarget = {
  id: 'system',
  label: (t) => t('session.linkActionSheet.openInBrowser', 'Open in system browser'),
  icon: ExternalLink,
  // Why: a host-only address names the host's network; the phone's browser would load nothing or
  // the wrong machine. It is hidden only while the host browser can take the link instead.
  isAvailable: (url, env) => env.sameMachine || env.openOnHost === undefined || !isHostOnlyUrl(url),
  open: (url) => void openExternalLink(url)
}

// Why hidden today: the phone-side proxy exists only as a spike screen, nothing opens a tunnel for
// it and no host advertises the capability, so `openOnDeviceProxied` is never set. A Toss-pinned
// environment hides it for good: WKWebView cannot send the Client Hints that identity needs.
const deviceProxiedTarget: LinkOpenTarget = {
  id: 'device-proxied',
  label: (t) => t('session.linkActionSheet.openOnDeviceProxied', 'Open on this device via host'),
  icon: Smartphone,
  isAvailable: (_url, env) =>
    env.openOnDeviceProxied !== undefined &&
    env.hostCapabilities?.includes(BROWSER_MOBILE_CLIENT_HOST_CAPABILITY) === true &&
    env.hostPinsBrowserIdentity !== true,
  open: (url, env) => env.openOnDeviceProxied?.(url)
}

/** In the order the chooser lists them. */
export const LINK_OPEN_TARGETS: readonly LinkOpenTarget[] = [
  hostTarget,
  deviceProxiedTarget,
  systemTarget
]

/** What a setting value means as a target; 'ask' has none. */
const TARGET_FOR_MODE: Record<Exclude<MobileLinkOpenMode, 'ask'>, string> = {
  'orca-browser': 'host',
  'phone-browser': 'system'
}

export function availableLinkOpenTargets(
  url: string,
  env: LinkOpenEnvironment,
  targets: readonly LinkOpenTarget[] = LINK_OPEN_TARGETS
): LinkOpenTarget[] {
  return isWebLinkUrl(url) ? targets.filter((target) => target.isAvailable(url, env)) : []
}

export type LinkTapDecision =
  | { kind: 'open'; target: LinkOpenTarget }
  | { kind: 'system' }
  | { kind: 'ask' }

/**
 * What a plain tap does. A host-only address goes to the host browser whenever it can open it;
 * everything else follows the saved setting, as it did before targets existed. Anything that is not
 * an http(s) link, or has no available target, goes to the system as before.
 */
export function resolveLinkTap(
  url: string,
  mode: MobileLinkOpenMode,
  env: LinkOpenEnvironment,
  targets: readonly LinkOpenTarget[] = LINK_OPEN_TARGETS
): LinkTapDecision {
  const available = availableLinkOpenTargets(url, env, targets)
  if (available.length === 0) {
    return { kind: 'system' }
  }
  const host = available.find((target) => target.id === 'host')
  if (host && isHostOnlyUrl(url)) {
    return { kind: 'open', target: host }
  }
  if (mode === 'ask') {
    return { kind: 'ask' }
  }
  const preferred = available.find((target) => target.id === TARGET_FOR_MODE[mode])
  return preferred ? { kind: 'open', target: preferred } : { kind: 'system' }
}
