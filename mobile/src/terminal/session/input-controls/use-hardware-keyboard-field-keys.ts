import { useRef, type RefObject } from 'react'
import {
  isHardwareKeyboardAttached,
  noteHardwareKeyEvent
} from '../../../platform/keyboard/hardware-keyboard'
import type { TerminalHardwareKeyCommand } from '../../key-input/terminal-hardware-key-chord'
import type { TerminalTextFieldKeyOptions } from '../../live-input/terminal-text-field-submit-binding'

/** The live-input field's hardware-keyboard options; paste, clear and selection hooks composed later install the command handler. */
export function useHardwareKeyboardFieldKeys(): {
  hardwareKeyCommandRef: RefObject<((command: TerminalHardwareKeyCommand) => boolean) | null>
  keyOptions: TerminalTextFieldKeyOptions
} {
  const hardwareKeyCommandRef = useRef<((command: TerminalHardwareKeyCommand) => boolean) | null>(
    null
  )
  return {
    hardwareKeyCommandRef,
    keyOptions: {
      hardwareKeyboard: isHardwareKeyboardAttached,
      onKeyCommand: (command) => hardwareKeyCommandRef.current?.(command) ?? false,
      onPhysicalKey: noteHardwareKeyEvent
    }
  }
}
