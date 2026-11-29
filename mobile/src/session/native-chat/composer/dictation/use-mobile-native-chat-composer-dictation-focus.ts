import { useState } from 'react'
import {
  prewarmMobileDictation,
  releaseMobileDictationAudio
} from '../../../../dictation/mobile-dictation-prewarm'
import { useMobileNativeChatComposerAutoSend } from './use-mobile-native-chat-composer-auto-send'

// Focus state of the composer plus the fork's dictation hooks on it: a focused composer asks for the
// recognizer status (audio stays off until a dictation starts), a blurred one lets the audio session
// go, and a dictation that ended on its own sends once its words reach the draft.
export function useDictationFocus(
  draftScopeKey: string | null | undefined,
  editing: boolean,
  value: string,
  canSend: boolean,
  send: () => unknown
): { focused: boolean; onFocus: () => void; onBlur: () => void } {
  const [focused, setFocused] = useState(false)
  useMobileNativeChatComposerAutoSend(draftScopeKey, editing, value, canSend, send)
  return {
    focused,
    onFocus: () => {
      setFocused(true)
      prewarmMobileDictation()
    },
    onBlur: () => {
      setFocused(false)
      releaseMobileDictationAudio()
    }
  }
}
