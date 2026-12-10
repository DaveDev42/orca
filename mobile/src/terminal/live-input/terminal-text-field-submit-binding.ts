import type { TextInputInstance } from 'react-native'
import type { TerminalHardwareKeyCommand } from '../key-input/terminal-hardware-key-chord'
import type { TerminalLiveAccessoryInput } from './terminal-live-accessory-input'

export type TerminalTextFieldKeyOptions = {
  /** Android: keep the hidden field's caret at the end while it holds text. */
  readonly keepCaretAtEnd?: () => boolean
  /** Read at each keydown: a hardware keyboard sends the field's editing keys to the terminal. */
  readonly hardwareKeyboard?: () => boolean
  /** Cmd chords desktop's terminal owns (paste, clear, select all, scroll); false leaves the key. */
  readonly onKeyCommand?: (command: TerminalHardwareKeyCommand) => boolean
  /** Every keydown the field sees, before it is mapped, for hardware-keyboard detection. */
  readonly onPhysicalKey?: (event: KeyboardEvent) => void
}

export type TerminalTextFieldSubmitBindingOptions = TerminalTextFieldKeyOptions

// Native editor actions submit during composition; the web platform sibling repairs RN Web’s missing submit signal.
export function bindTerminalTextFieldSubmit(
  _node: TextInputInstance | null,
  _onSubmit: () => void,
  _onKeyChord?: (input: TerminalLiveAccessoryInput) => boolean,
  _onCompositionEnd?: (text: string) => void,
  _keyOptions?: TerminalTextFieldKeyOptions
): () => void {
  return () => {}
}
