import { useContext, useId } from 'react'
import { MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX } from '../../composer/drafts/mobile-native-chat-text-destinations'
import { MobileQueuedMessageComposerContext } from '../queued-messages/mobile-queued-message-composer-context'
import type { AskDictation } from './MobileNativeChatAskOtherInput'
import { MobileDictationHostContext } from '../../../../dictation/mobile-dictation-host-context'

// A question card in a session takes the session's dictation, as the composer does; the ask scope keeps the card up while it runs.
export function useMobileNativeChatSessionAskDictation(): AskDictation | null {
  const session = useContext(MobileQueuedMessageComposerContext)
  const scopePrefix = `${MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX}${useId()}`
  const ownerTarget = useContext(MobileDictationHostContext)?.owner?.target
  // As a bot item's card: only the question whose Other field the running dictation writes into scrolls for it.
  const activeQuestionKey =
    (session?.micActive === true || session?.micProcessing === true) &&
    ownerTarget?.field === 'chat' &&
    ownerTarget.scope.startsWith(`${scopePrefix}:`)
      ? ownerTarget.scope.slice(scopePrefix.length + 1)
      : null
  if (!session?.onMicPress) {
    return null
  }
  return {
    scopePrefix,
    activeQuestionKey,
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
