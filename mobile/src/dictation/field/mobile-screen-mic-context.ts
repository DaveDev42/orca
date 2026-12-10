import { createContext, useContext, type ComponentType } from 'react'
import type { MobileNativeChatMicProps } from '../../session/native-chat/composer/dictation/MobileNativeChatComposerMic'
import type { MobileDictationLive } from '../mobile-dictation-live-context'
import { MobileQueuedMessageComposerContext } from '../../session/native-chat/input/queued-messages/mobile-queued-message-composer-context'

/** The screen's one dictation, as a mic's handlers, for any text field under it. Each screen with
 *  its own dictation (a session, a group room, a shared agent's chat) provides its own; the host
 *  document provides one for every other page (MobileFieldDictationScope). None: no mic. */
export type MobileFieldMicControlProps = MobileNativeChatMicProps & { disabled: boolean }
export type MobileScreenMic = MobileNativeChatMicProps & {
  /** The dictation's live state for the field's mic (Retry, cancel); unset, the surrounding one. */
  live?: MobileDictationLive | null
  /** The mic button to draw (the chat's), given by the screen so a plain field's module stays
   *  light: TextField and MessageBox load no dictation code of their own. */
  control?: ComponentType<MobileFieldMicControlProps>
}
export const MobileScreenMicContext = createContext<MobileScreenMic | null>(null)

let registeredControl: ComponentType<MobileFieldMicControlProps> | undefined
/** The app's mic button for plain fields, set once by the host document's dictation scope (so the
 *  fields' own modules, and their tests, load no dictation code). */
export function registerMobileFieldMicControl(
  control: ComponentType<MobileFieldMicControlProps>
): void {
  registeredControl = control
}
export function mobileFieldMicControl(): ComponentType<MobileFieldMicControlProps> | undefined {
  return registeredControl
}

/** The mic a field under this point dictates with: a chat's own, else the screen's. */
export function useMobileScreenMic(): MobileScreenMic | null {
  const chat = useContext(MobileQueuedMessageComposerContext)
  const screen = useContext(MobileScreenMicContext)
  return chat?.onMicPress ? chat : screen
}
