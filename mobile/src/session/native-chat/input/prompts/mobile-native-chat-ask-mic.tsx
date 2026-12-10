import { useLayoutEffect, useRef } from 'react'
import { insertDictationText } from '../../../../dictation/mobile-dictation-text-insertion'
import { useMobileFieldMic } from '../../../../dictation/field/use-mobile-field-mic'
import { MobileNativeChatComposerMic } from '../../composer/dictation/MobileNativeChatComposerMic'
import { MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX } from '../../composer/drafts/mobile-native-chat-text-destinations'

// The screen's dictation, as any field's (a chat's, a bot item page's, any other page's): it lands
// in the typed answer of the step shown when it started.
export function useMobileNativeChatAskMic(answer: {
  index: number
  /** Each question's identity, so a transcript follows its question when the list changes. */
  questionKeys: readonly string[] | undefined
  otherText: readonly string[]
  setOther: (qi: number, value: string) => void
  submitting: boolean
}): { trailing: React.JSX.Element | undefined } {
  const answerRef = useRef(answer)
  useLayoutEffect(() => {
    answerRef.current = answer
  })
  // The step shown when the dictation started aimed here.
  const startedRef = useRef<{ index: number; key: string | undefined } | null>(null)
  const { mic } = useMobileFieldMic({
    scopePrefix: MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX,
    control: MobileNativeChatComposerMic,
    disabled: answer.submitting,
    insert: (text) => {
      const { questionKeys, otherText, setOther, index } = answerRef.current
      const started = startedRef.current ?? { index, key: questionKeys?.[index] }
      startedRef.current = null
      const qi =
        started.key === undefined ? started.index : (questionKeys?.indexOf(started.key) ?? -1)
      // Its question was answered elsewhere and left the card.
      if (qi === -1) {
        return false
      }
      setOther(qi, insertDictationText(otherText[qi] ?? '', text, null).text)
      return true
    },
    onCapture: () => {
      const { questionKeys, index } = answerRef.current
      startedRef.current = { index, key: questionKeys?.[index] }
    }
  })
  return { trailing: mic }
}
