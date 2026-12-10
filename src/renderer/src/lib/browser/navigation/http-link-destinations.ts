import { showLinkOpenInGroupRefusedToast } from '@/lib/files/open/terminal-file-open-in-group-toast'
import { beginLinkOpenRequest } from '../../links/link-open-request'
import { translate } from '@/i18n/i18n'
import {
  openHttpLink,
  captureHttpLinkIntent,
  canHttpLinkOpenInSourceGroup,
  httpLinkModifierInverts
} from '@/lib/browser/navigation/http-link-routing'
import { resolveModifierRouting } from './http-link-modifier-routing'
import { isRemoteLoopbackHttpLink } from '@/lib/browser/navigation/http-link-localhost-route'
import type { HttpLinkSourceOwner } from '@/lib/browser/navigation/http-link-routing'
import type { BrowserLinkOpenContext } from './browser-link-destination'
import type { HttpLinkBrowserRequestFields } from './http-link-browser-placement'
import type { Translate } from '@/i18n/use-translate'
import type { BrowserClientHostPlacementPreference } from '#shared/browser/client-hosting/browser-client-host-placement'

export type OpenHttpLinkOptions = {
  worktreeId?: string | null
  /** Opt-in for routing a remote-owned source through its managed browser. */
  allowRemoteInApp?: boolean
  /** Preserve a source surface's existing desktop-browser provider for remote documents. */
  allowClientBrowserFallback?: boolean
  /** Unconditional: always use the system browser regardless of settings. */
  forceSystemBrowser?: boolean
  /** Unconditional for local sources: open inside Orca regardless of settings. */
  forceInApp?: boolean
  /** The Shift escape-hatch modifier was held; resolveModifierRouting decides what it means. */
  modifierHeld?: boolean
  sourceOwner?: HttpLinkSourceOwner
  /** Where a remote-owned Orca tab renders; omitted keeps the automatic choice. */
  placementPreference?: HttpLinkPlacement
  linkContext?: BrowserLinkOpenContext
  onBrowserOpenComplete?: (result: HttpLinkBrowserCompletion) => void
}

export type HttpLinkBrowserCompletion = { pageId: string | null; background: boolean }

type WorkspaceHttpLinkBrowserRequest = HttpLinkBrowserRequestFields & {
  workspaceId: string
  url: string
  intent: { kind: 'url' }
  linkContext?: BrowserLinkOpenContext
  expectedRuntimeEnvironmentId?: string
  expectedSshConnectionId?: string
  allowClientBrowserFallback?: boolean
  allowSshDeviceBrowser?: boolean
  placementPreference?: BrowserClientHostPlacementPreference
}

/** Resolves to the page id when the page renders on this desktop, else null. */
export type WorkspaceHttpLinkBrowserOpener = (
  request: WorkspaceHttpLinkBrowserRequest
) => Promise<string | null | void>

// Keep original terminal catalog keys: their shipped translations are now shared with native chat.

export type HttpLinkDestination = 'orca' | 'system'

/** Where a remote environment's Orca tab renders: on this device, or on the server (streamed). */
export type HttpLinkPlacement = Exclude<BrowserClientHostPlacementPreference, 'auto'>

export type HttpLinkActionDestinations = {
  primary: HttpLinkDestination
  alternate?: HttpLinkDestination
  /** Only for a remote runtime owner that can place a tab either way, the default first.
   *  Absent means one Orca row whose placement is automatic. */
  orcaPlacements?: readonly [HttpLinkPlacement, HttpLinkPlacement]
}

export type HttpLinkOpener = (
  destination: HttpLinkDestination | undefined,
  placement?: HttpLinkPlacement
) => void | Promise<void>

export type HttpLinkAction = {
  external?: boolean
  label: string
  run: () => void | Promise<void>
}

export function canSourceOwnerOpenInOrca(
  sourceOwner: HttpLinkSourceOwner,
  canOpenOwnedBrowser: boolean
): boolean {
  return (
    sourceOwner.kind === 'local' ||
    ((sourceOwner.kind === 'runtime' || sourceOwner.kind === 'ssh') && canOpenOwnedBrowser)
  )
}

/** Which destinations a clicked link offers, primary first; a remote source that
 *  cannot reach Orca's managed browser offers only the system browser. */
export function httpLinkActionDestinationsFor(
  settings: { openLinksInApp?: boolean } | null | undefined,
  sourceOwner: HttpLinkSourceOwner,
  canOpenOwnedBrowser: boolean,
  url?: string,
  worktreeId?: string | null,
  orcaPlacements?: HttpLinkActionDestinations['orcaPlacements']
): HttpLinkActionDestinations {
  if (!canSourceOwnerOpenInOrca(sourceOwner, canOpenOwnedBrowser)) {
    return { primary: 'system' }
  }
  const placements = orcaPlacements && sourceOwner.kind === 'runtime' ? { orcaPlacements } : {}
  return settings?.openLinksInApp === true || isRemoteLoopbackHttpLink(url, sourceOwner, worktreeId)
    ? { primary: 'orca', alternate: 'system', ...placements }
    : { primary: 'system', alternate: 'orca', ...placements }
}

/** Where a modifier click goes; Shift reaches the alternate only as the inversion setting allows. */
export function httpLinkDirectClickDestination(
  { primary, alternate }: HttpLinkActionDestinations,
  shiftKey: boolean
): HttpLinkDestination {
  const { wantsOrca, wantsSystemBrowser } = resolveModifierRouting(
    shiftKey,
    primary === 'orca',
    httpLinkModifierInverts()
  )
  const takesAlternate = alternate === 'orca' ? wantsOrca : wantsSystemBrowser
  return alternate && takesAlternate ? alternate : primary
}

export function httpLinkDestinationLabel(
  destination: HttpLinkDestination,
  t: Translate = translate,
  placement?: HttpLinkPlacement,
  withPlacements = false
): string {
  if (placement) {
    return placement === 'client'
      ? t(
          'auto.components.terminal.pane.TerminalLinkActionPopover.orcaBrowserThisDevice',
          'Orca Browser (This device)'
        )
      : t(
          'auto.components.terminal.pane.TerminalLinkActionPopover.orcaBrowserRemoteStreaming',
          'Orca Browser (Remote streaming)'
        )
  }
  if (withPlacements && destination === 'system') {
    return t(
      'auto.components.terminal.pane.TerminalLinkActionPopover.systemBrowserChoice',
      'System Browser'
    )
  }
  return destination === 'orca'
    ? t('auto.components.terminal.pane.TerminalLinkActionPopover.orcaBrowser', 'Orca Browser')
    : t('auto.components.terminal.pane.TerminalLinkActionPopover.systemBrowser', 'System Browser')
}

export function buildHttpLinkActions(
  destinations: HttpLinkActionDestinations | undefined,
  open: HttpLinkOpener,
  source?: {
    worktreeId: string
    url: string
    sourceOwner?: HttpLinkSourceOwner
    sourceTabId?: string | null
    openInSourceGroup: () => void | Promise<void>
  },
  t: Translate = translate
): { primary: HttpLinkAction; alternate?: HttpLinkAction; secondaryActions?: HttpLinkAction[] } {
  const primaryDestination = destinations?.primary
  const placements = destinations?.orcaPlacements
  // Why: with a placement choice the Orca slot gets the default placement and the other
  // placement follows as an extra row, so the click shortcuts keep opening what they labelled.
  const rowFor = (destination: HttpLinkDestination): HttpLinkAction => {
    const placement = destination === 'orca' && placements ? placements[0] : undefined
    return {
      external: destination === 'system',
      label: httpLinkDestinationLabel(destination, t, placement, Boolean(placements)),
      run: () => (placement ? open(destination, placement) : open(destination))
    }
  }
  const primary: HttpLinkAction = primaryDestination
    ? rowFor(primaryDestination)
    : {
        external: false,
        label: t('auto.components.terminal.pane.TerminalLinkActionPopover.openLink', 'Open link'),
        run: () => open(primaryDestination)
      }
  const orcaOffered = destinations?.primary === 'orca' || destinations?.alternate === 'orca'
  const placementRow: HttpLinkAction[] =
    placements && orcaOffered
      ? [
          {
            external: false,
            label: httpLinkDestinationLabel('orca', t, placements[1]),
            run: () => open('orca', placements[1])
          }
        ]
      : []
  const openInNewTab: HttpLinkAction[] =
    source &&
    orcaOffered &&
    canHttpLinkOpenInSourceGroup(
      source.worktreeId,
      source.sourceTabId,
      source.url,
      source.sourceOwner
    )
      ? [
          {
            label: t(
              'auto.components.terminal.pane.TerminalLinkActionPopover.openInNewTab',
              'Open in new tab'
            ),
            run: source.openInSourceGroup
          }
        ]
      : []
  const extra = [...placementRow, ...openInNewTab]
  const secondaryActions = extra.length > 0 ? extra : undefined
  if (!destinations?.alternate) {
    return { primary, ...(secondaryActions ? { secondaryActions } : {}) }
  }
  const alternateDestination = destinations.alternate
  const alternate = rowFor(alternateDestination)
  // Local HTML files have no source URL here and always use Shift for the other browser.
  if (source && httpLinkDirectClickDestination(destinations, true) !== alternateDestination) {
    return { primary, secondaryActions: [alternate, ...(secondaryActions ?? [])] }
  }
  return { primary, alternate, ...(secondaryActions ? { secondaryActions } : {}) }
}

export type HttpLinkRoutingPreferenceRequester = (
  url: string
) => boolean | Promise<boolean> | null | undefined

export type RoutedHttpLinkOptions = {
  onBrowserOpenComplete?: (result: HttpLinkBrowserCompletion) => void
  worktreeId: string
  sourceTabId?: string | null
  openInSourceGroup?: boolean
  sourceOwner?: HttpLinkSourceOwner
  modifierHeld?: boolean
  forceDestination?: HttpLinkDestination
  /** With forceDestination 'orca': where a remote-owned tab renders. */
  forcePlacement?: HttpLinkPlacement
  requestOpenLinksInAppPreference?: HttpLinkRoutingPreferenceRequester
}

export function openRoutedHttpLink(url: string, deps: RoutedHttpLinkOptions): void {
  const isCurrentRequest = beginLinkOpenRequest()
  const linkIntent = captureHttpLinkIntent(
    deps.worktreeId,
    deps.sourceTabId,
    deps.openInSourceGroup
  )
  if (deps.openInSourceGroup && !linkIntent) {
    showLinkOpenInGroupRefusedToast()
    return
  }
  const linkContext = deps.sourceTabId ? { linkIntent, isCurrentRequest } : undefined
  // Why: the clicked link's owner beats the global active runtime for both local and remote routes.
  const sourceOwner = deps.sourceOwner ?? { kind: 'local' }
  if (deps.forceDestination) {
    openHttpLink(url, {
      ...(linkContext ? { linkContext } : {}),
      allowRemoteInApp: true,
      worktreeId: deps.worktreeId,
      forceInApp: deps.forceDestination === 'orca',
      forceSystemBrowser: deps.forceDestination === 'system',
      ...(deps.forcePlacement ? { placementPreference: deps.forcePlacement } : {}),
      sourceOwner,
      ...(deps.onBrowserOpenComplete ? { onBrowserOpenComplete: deps.onBrowserOpenComplete } : {})
    })
    return
  }
  if (deps.modifierHeld) {
    // Explicit modifier routing skips the one-time preference prompt; openHttpLink resolves its destination.
    openHttpLink(url, {
      ...(linkContext ? { linkContext } : {}),
      allowRemoteInApp: true,
      worktreeId: deps.worktreeId,
      modifierHeld: true,
      sourceOwner,
      ...(deps.onBrowserOpenComplete ? { onBrowserOpenComplete: deps.onBrowserOpenComplete } : {})
    })
    return
  }

  // Why: remote sources use the persisted routing preference and never prompt the viewing client.
  const preferenceDecision =
    sourceOwner.kind === 'local' ? deps.requestOpenLinksInAppPreference?.(url) : null
  if (preferenceDecision === null || preferenceDecision === undefined) {
    openHttpLink(url, {
      ...(linkContext ? { linkContext } : {}),
      allowRemoteInApp: true,
      worktreeId: deps.worktreeId,
      sourceOwner,
      ...(deps.onBrowserOpenComplete ? { onBrowserOpenComplete: deps.onBrowserOpenComplete } : {})
    })
    return
  }

  // Prevent native navigation before awaiting the initial routing-preference dialog.
  void Promise.resolve(preferenceDecision)
    .then((openInOrca) => {
      openHttpLink(url, {
        ...(linkContext ? { linkContext } : {}),
        allowRemoteInApp: true,
        worktreeId: deps.worktreeId,
        forceSystemBrowser: !openInOrca,
        sourceOwner,
        ...(deps.onBrowserOpenComplete ? { onBrowserOpenComplete: deps.onBrowserOpenComplete } : {})
      })
    })
    .catch(() => {
      openHttpLink(url, {
        ...(linkContext ? { linkContext } : {}),
        allowRemoteInApp: true,
        worktreeId: deps.worktreeId,
        forceSystemBrowser: true,
        sourceOwner,
        ...(deps.onBrowserOpenComplete ? { onBrowserOpenComplete: deps.onBrowserOpenComplete } : {})
      })
    })
}
