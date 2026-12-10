import { useContext, useId } from 'react'
import { MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX } from '../../composer/drafts/mobile-native-chat-text-destinations'
import { MobileQueuedMessageComposerContext } from '../queued-messages/mobile-queued-message-composer-context'
import type { AskDictation } from './MobileNativeChatAskOtherInput'

// A question card in a session takes the session's dictation, as the composer does; the ask scope keeps the card up while it runs.
export function useMobileNativeChatSessionAskDictation(): AskDictation | null {
  const session = useContext(MobileQueuedMessageComposerContext)
  const scopePrefix = `${MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX}${useId()}`
  if (!session?.onMicPress) {
    return null
  }
  return {
    scopePrefix,
    mic: {
      onMicPress: session.onMicPress,
      micActive: session.micActive,
      micStarting: session.micStarting,
      micProcessing: session.micProcessing,
      dictationMode: session.dictationMode,
      onMicPressIn: session.onMicPressIn,
      onMicPressOut: session.onMicPressOut
    }
  }
}
