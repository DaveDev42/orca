import type { RefObject } from 'react'
import type { TextInputInstance, TextInputProps } from 'react-native'

/** Native fields bind no send chord, as the composer's native field ignores its own; the page binds it (.web). */
export function useAskOtherSubmitChord(
  _inputRef: RefObject<TextInputInstance | null>,
  _onSubmit: () => void
): TextInputProps['onKeyPress'] {
  return undefined
}
