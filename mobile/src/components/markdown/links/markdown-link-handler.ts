import { createContext } from 'react'
import { openExternalLink } from '../../../platform/external-links/external-link'

// Screens that offer choices for a tapped web link provide this; elsewhere the system browser opens it.
export const MarkdownLinkHandlerContext = createContext<(url: string) => void>(openExternalLink)

// Long-pressing a web link offers every place it can open. Absent where a screen has no chooser, so a link there only taps.
export const MarkdownLinkLongPressContext = createContext<((url: string) => void) | undefined>(
  undefined
)
