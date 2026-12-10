import { useContext, useId } from 'react'
import { MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX } from '../../composer/drafts/mobile-native-chat-text-destinations'
import { useMobileScreenMic } from '../../../../dictation/field/mobile-screen-mic-context'
import type { AskDictation } from './MobileNativeChatAskOtherInput'
import { MobileDictationHostContext } from '../../../../dictation/mobile-dictation-host-context'

// A question card outside a bot item (which gives its own) takes the screen's dictation (a chat's,
// any other page's), as any field does; the ask scope keeps the card up while it runs.
export function useMobileNativeChatSessionAskDictation(): AskDictation | null {
  const screen = useMobileScreenMic()
  const scopePrefix = `${MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX}${useId()}`
  const ownerTarget = useContext(MobileDictationHostContext)?.owner?.target
  // As a bot item's card: only the question whose Other field the running dictation writes into scrolls for it.
  const activeQuestionKey =
    (screen?.micActive === true || screen?.micProcessing === true) &&
    ownerTarget?.field === 'chat' &&
    ownerTarget.scope.startsWith(`${scopePrefix}:`)
      ? ownerTarget.scope.slice(scopePrefix.length + 1)
      : null
  if (!screen?.onMicPress) {
    return null
  }
  return {
    scopePrefix,
    activeQuestionKey,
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
