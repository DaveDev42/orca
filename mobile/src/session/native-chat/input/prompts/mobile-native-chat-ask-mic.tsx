import { useId } from 'react'
import { MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX } from '../../composer/drafts/mobile-native-chat-text-destinations'
import { useMobileScreenMic } from '../../../../dictation/field/mobile-screen-mic-context'
import type { AskDictation } from './MobileNativeChatAskOtherInput'

// A question card outside a bot item (which gives its own) takes the screen's dictation (a chat's,
// any other page's), as any field does; the ask scope keeps the card up while it runs.
export function useMobileNativeChatSessionAskDictation(): AskDictation | null {
  const screen = useMobileScreenMic()
  const scopePrefix = `${MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX}${useId()}`
  if (!screen?.onMicPress) {
    return null
  }
  return {
    scopePrefix,
    mic: {
      onMicPress: screen.onMicPress,
      micActive: screen.micActive,
      micStarting: screen.micStarting,
      micProcessing: screen.micProcessing,
      dictationMode: screen.dictationMode,
      onMicPressIn: screen.onMicPressIn,
      onMicPressOut: screen.onMicPressOut
    }
  }
}
