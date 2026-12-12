import type { RefObject } from 'react'
import { NativeChatDictationButton } from '../native-chat/composer/controls/NativeChatDictationButton'
import { useNativeChatDictation } from '../native-chat/composer/editor/use-native-chat-dictation'

type Focusable = { focus: () => void }

/**
 * The composer's mic for any other prose field: it focuses the field, then starts or stops dictation the way
 * the shortcut does, so the words land at the field's caret. Mark the field `data-dictation-mic` for the
 * desktop dictation field ratchet.
 */
export function FieldDictationMic({
  inputRef,
  disabled = false,
  placement = 'field'
}: {
  inputRef: RefObject<Focusable | null>
  disabled?: boolean
  placement?: 'field' | 'pane-title'
}): React.JSX.Element {
  const dictation = useNativeChatDictation(inputRef, disabled)
  return (
    <NativeChatDictationButton
      disabled={dictation.dictationDisabled}
      isDictating={dictation.isDictating}
      isHoldMode={dictation.isDictationHoldMode}
      onToggle={dictation.toggleDictation}
      onHoldStart={dictation.startHoldDictation}
      onHoldEnd={dictation.stopHoldDictation}
      placement={placement}
    />
  )
}
