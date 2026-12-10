import { withDictationPrewarm } from '../../../../dictation/mobile-dictation-prewarm'
import { useMobileComposerFocus } from './mobile-native-chat-draft-inputs'

// The composer's focus props, with a focused composer asking for the recognizer status. A separate hook so the
// composer stays inside its line budget.
export function usePrewarmedComposerFocus(
  scope: string | null | undefined
): ReturnType<typeof useMobileComposerFocus> {
  const focus = useMobileComposerFocus(scope)
  return { ...focus, fieldFocusProps: withDictationPrewarm(focus.fieldFocusProps) }
}
