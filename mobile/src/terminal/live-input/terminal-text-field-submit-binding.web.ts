import type { TextInputInstance } from 'react-native'
import { hostOs } from '../../platform/host-os'
import { isAndroidUserAgent } from '../../platform/text-input/live-input-composing-range'
import {
  isHangulText,
  resolveTerminalHardwareKey,
  type TerminalHardwareKeyCommand
} from '../key-input/terminal-hardware-key-chord'
import type { TerminalLiveAccessoryInput } from './terminal-live-accessory-input'
import type { TerminalTextFieldKeyOptions } from './terminal-text-field-submit-binding'
import {
  publishLiveInputPreedit,
  toggleKeyboardReadout
} from '../../platform/keyboard/keyboard-input-view-state'

// Cmd+Ctrl+Option+K opens the keyboard readout; no system or terminal chord uses it.
function isReadoutChord(event: KeyboardEvent): boolean {
  return event.metaKey && event.ctrlKey && event.altKey && event.code === 'KeyK'
}

// Safari can re-deliver a key the input method processed once composition has ended; a chord
// already sent from inside the composition swallows that echo instead of sending twice.
const COMPOSED_CHORD_ECHO_MS = 80

// RN Web skips composing Enter keydowns; beforeinput line breaks recover those submits.
// Submitted keydowns are cancelled, preventing duplicates; candidate acceptance emits insertCompositionText and remains untouched.
// A commit's last input event still reports composing and none follows compositionend, so report the commit here.
export function bindTerminalTextFieldSubmit(
  node: TextInputInstance | null,
  onSubmit: () => void,
  onKeyChord?: (input: TerminalLiveAccessoryInput) => boolean,
  onCompositionEnd?: (text: string) => void,
  keyOptions?: TerminalTextFieldKeyOptions
): () => void {
  if (!(node instanceof HTMLInputElement) && !(node instanceof HTMLTextAreaElement)) {
    return () => {}
  }
  const field = node
  // The browser's field binds without key options: no readout chord and no preedit chip.
  const keyed = keyOptions?.onKeyCommand !== undefined
  const updateComposition = (event: Event): void => {
    if (event instanceof CompositionEvent) {
      const data = event.data ?? ''
      publishLiveInputPreedit(data)
    }
  }
  const submitOnLineBreak = (event: Event): void => {
    if (!(event instanceof InputEvent)) {
      return
    }
    if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') {
      return
    }
    event.preventDefault()
    onSubmit()
  }
  const os = hostOs()
  const captureHardwareChords = os === 'android' || os === 'ios'
  let composing = false
  // Only repair Android's collapsed caret-at-0 reset on a non-empty hidden field; leaves iOS
  // trackpad/Cmd+A and paired-bracket caret placement (e.g. （|）) untouched.
  const pinCaretFromZeroToEnd = (): void => {
    if (
      !isAndroidUserAgent() ||
      !keyOptions?.keepCaretAtEnd?.() ||
      composing ||
      document.activeElement !== field
    ) {
      return
    }
    const end = field.value.length
    if (end > 0 && field.selectionStart === 0 && field.selectionEnd === 0) {
      try {
        field.setSelectionRange(end, end)
      } catch {}
    }
  }
  let composedChord: { code: string; at: number } | null = null
  const startComposition = (): void => {
    composing = true
  }
  const endComposition = (): void => {
    composing = false
    publishLiveInputPreedit('')
    onCompositionEnd?.(field.value)
    pinCaretFromZeroToEnd()
    queueMicrotask(pinCaretFromZeroToEnd)
  }
  const handleBlur = (): void => {
    composing = false
  }
  // A script clear mid-composition emits no compositionend; clear stale composing on non-composing input.
  const syncComposingOnInput = (event: Event): void => {
    if (event instanceof InputEvent && !event.isComposing) {
      composing = false
    }
  }
  const deliver = (
    decision: ReturnType<typeof resolveTerminalHardwareKey>,
    onKeyCommand: ((command: TerminalHardwareKeyCommand) => boolean) | undefined
  ): boolean => {
    switch (decision.kind) {
      case 'pass':
        return false
      case 'consume':
        return onKeyCommand !== undefined
      case 'send':
        return onKeyChord?.(decision.input) ?? false
      case 'command':
        return onKeyCommand?.(decision.command) ?? false
      default:
        decision satisfies never
        return false
    }
  }
  const captureKeyChord = (event: Event): void => {
    if (!(event instanceof KeyboardEvent)) {
      return
    }
    if (!captureHardwareChords || !onKeyChord || event.defaultPrevented) {
      return
    }
    keyOptions?.onPhysicalKey?.(event)
    const imeKey = composing || event.isComposing || event.keyCode === 229
    if (keyed && isReadoutChord(event)) {
      toggleKeyboardReadout()
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (
      composedChord !== null &&
      !event.repeat &&
      event.code === composedChord.code &&
      performance.now() - composedChord.at < COMPOSED_CHORD_ECHO_MS
    ) {
      composedChord = null
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const decision = resolveTerminalHardwareKey(
      {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        // Apple keyboards have no AltGr; WebKit may still report Option as AltGraph, and Option is Meta here.
        altGraph: os !== 'ios' && event.getModifierState('AltGraph')
      },
      {
        os,
        hardwareKeyboard: keyOptions?.hardwareKeyboard?.() ?? false,
        composing: imeKey,
        hangulComposition: isHangulText(field.value)
      }
    )
    // A chord inside a Hangul word: the send commits the held syllable ahead of the chord's bytes,
    // the order a Korean input method on a Mac gives Terminal (word, then Esc / Ctrl+C / arrow).
    if (!deliver(decision, keyOptions?.onKeyCommand)) {
      // Passed keys are the field's or the input method's: an edit, a typed character, a candidate.
      return
    }
    composedChord = imeKey ? { code: event.code, at: performance.now() } : null
    // The send committed the marked text and emptied the field, so no composition is left to wait on.
    composing = false
    publishLiveInputPreedit('')
    event.preventDefault()
    event.stopPropagation()
  }
  field.addEventListener('beforeinput', submitOnLineBreak)
  field.addEventListener('compositionstart', startComposition)
  field.addEventListener('compositionend', endComposition)
  field.addEventListener('blur', handleBlur)
  field.addEventListener('focus', pinCaretFromZeroToEnd)
  field.addEventListener('input', syncComposingOnInput)
  field.addEventListener('keydown', captureKeyChord, true)
  document.addEventListener('selectionchange', pinCaretFromZeroToEnd)
  if (keyed) {
    field.addEventListener('compositionupdate', updateComposition)
  }
  return () => {
    field.removeEventListener('compositionupdate', updateComposition)
    field.removeEventListener('beforeinput', submitOnLineBreak)
    field.removeEventListener('compositionstart', startComposition)
    field.removeEventListener('compositionend', endComposition)
    field.removeEventListener('blur', handleBlur)
    field.removeEventListener('focus', pinCaretFromZeroToEnd)
    field.removeEventListener('input', syncComposingOnInput)
    field.removeEventListener('keydown', captureKeyChord, true)
    document.removeEventListener('selectionchange', pinCaretFromZeroToEnd)
  }
}
