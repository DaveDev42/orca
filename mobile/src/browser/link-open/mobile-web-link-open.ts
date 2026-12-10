import { openExternalLink } from '../../platform/external-links/external-link'
import type { MobileLinkOpenMode } from '../../storage/preferences'
import { resolveLinkTap } from './link-open-targets'

/**
 * Where a web link tapped in terminal output or chat opens. The phone's browser stands in
 * wherever no Orca browser tab can open (see useOpenUrlInOrca).
 */
export function openMobileWebLink(
  url: string,
  mode: MobileLinkOpenMode,
  openInOrca: ((url: string) => void) | undefined,
  ask: (url: string) => void
): void {
  const env = { openOnHost: openInOrca, sameMachine: false }
  const decision = resolveLinkTap(url, mode, env)
  if (decision.kind === 'open') {
    decision.target.open(url, env)
  } else if (decision.kind === 'ask') {
    ask(url)
  } else {
    void openExternalLink(url)
  }
}
