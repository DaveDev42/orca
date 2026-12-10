import { useEffect, useRef, type RefObject } from 'react'
import type { TextInputInstance, TextInputProps } from 'react-native'
import { primaryModifierKey } from '../../../../platform/keyboard/primary-modifier-key'
import { mobileNativeChatComposerFieldKeyAction } from '../../composer/field/mobile-native-chat-composer-field-key'

/**
 * The composer's send chord in a question card's Other field: Cmd+Enter (Ctrl+Enter off Apple
 * keyboards) confirms the step as Send does, with the composer's rules for IME compositions and
 * held keys. Plain Enter keeps its newline. A multiline field never fires onSubmitEditing, so
 * without this the chord did nothing on an iPad keyboard.
 */
export function useAskOtherSubmitChord(
  inputRef: RefObject<TextInputInstance | null>,
  onSubmit: () => void
): TextInputProps['onKeyPress'] {
  // The text of the open composition, which the key handler cannot read from the field.
  const composingText = useRef('')
  useEffect(() => {
    const field: unknown = inputRef.current
    if (!(field instanceof HTMLElement)) {
      return
    }
    const update = (event: Event) => {
      composingText.current = event instanceof CompositionEvent ? event.data : ''
    }
    const reset = () => {
      composingText.current = ''
    }
    field.addEventListener('compositionstart', reset)
    field.addEventListener('compositionupdate', update)
    field.addEventListener('compositionend', reset)
    return () => {
      field.removeEventListener('compositionstart', reset)
      field.removeEventListener('compositionupdate', update)
      field.removeEventListener('compositionend', reset)
    }
  }, [inputRef])
  return (event) => {
    const key: unknown = event.nativeEvent
    if (event.defaultPrevented || !(key instanceof KeyboardEvent)) {
      return
    }
    const action = mobileNativeChatComposerFieldKeyAction(key, {
      composingText: composingText.current,
      primaryModifier: primaryModifierKey(),
      canSubmit: true,
      canAcceptSuggestion: false
    })
    if (action === 'pass') {
      return
    }
    event.preventDefault()
    if (action === 'submit') {
      onSubmit()
    }
  }
}
