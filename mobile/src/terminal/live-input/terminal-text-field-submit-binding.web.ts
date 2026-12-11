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
  traceKeyboard,
  traceKeyCode,
  traceSequenceName
} from '../../platform/keyboard/keyboard-trace'
import {
  publishLiveInputPreedit,
  toggleKeyboardReadout
} from '../../platform/keyboard/keyboard-input-view-state'

// Cmd+Ctrl+Option+K opens the keyboard readout; no system or terminal chord uses it.
function isReadoutChord(event: KeyboardEvent): boolean {
  return event.metaKey && event.ctrlKey && event.altKey && event.code === 'KeyK'
}

function decisionLabel(decision: ReturnType<typeof resolveTerminalHardwareKey>): {
  readonly decision: string
  readonly seq?: string
  readonly len?: number
  readonly endsField?: boolean
} {
  switch (decision.kind) {
    case 'send':
      return {
        decision: 'send',
        seq: traceSequenceName(decision.input.bytes),
        len: decision.input.bytes.length,
        endsField: decision.input.endsFieldSession === true
      }
    case 'command':
      return { decision: `command:${decision.command}` }
    default:
      return { decision: decision.kind }
  }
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
  // The browser's field binds without key options and is not traced.
  const traced = keyOptions?.onKeyCommand !== undefined
  const trace = (event: string, fields: Parameters<typeof traceKeyboard>[1] = {}): void => {
    if (traced) {
      traceKeyboard(event, { fieldLen: field.value.length, ...fields })
    }
  }
  const traceInput = (event: Event): void => {
    if (event instanceof InputEvent) {
      trace(event.type, {
        inputType: event.inputType,
        dataLen: event.data?.length ?? 0,
        composing: event.isComposing
      })
    }
  }
  const traceFocus = (event: Event): void => trace(event.type)
  const traceKeyUp = (event: Event): void => {
    if (event instanceof KeyboardEvent) {
      trace('keyup', {
        code: traceKeyCode(event.code, {
          ctrl: event.ctrlKey,
          alt: event.altKey,
          meta: event.metaKey
        })
      })
    }
  }
  const updateComposition = (event: Event): void => {
    if (event instanceof CompositionEvent) {
      const data = event.data ?? ''
      publishLiveInputPreedit(data)
      trace('compositionupdate', { dataLen: data.length })
    }
  }
  const submitOnLineBreak = (event: Event): void => {
    traceInput(event)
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
    trace('compositionstart')
  }
  const endComposition = (): void => {
    composing = false
    publishLiveInputPreedit('')
    trace('compositionend')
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
    const keyFields = {
      code: traceKeyCode(event.code, {
        ctrl: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey
      }),
      // Named keys only: a printable key's value is typed text.
      named: /^[A-Z][A-Za-z0-9]+$/.test(event.key) ? event.key.slice(0, 24) : null,
      mods: [
        event.ctrlKey ? 'C' : '',
        event.altKey ? 'A' : '',
        event.shiftKey ? 'S' : '',
        event.metaKey ? 'M' : ''
      ].join(''),
      repeat: event.repeat,
      composing: imeKey,
      hw: keyOptions?.hardwareKeyboard?.() ?? false
    }
    if (traced && isReadoutChord(event)) {
      toggleKeyboardReadout()
      trace('keydown', { ...keyFields, decision: 'readout-toggle' })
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
      trace('keydown', { ...keyFields, decision: 'dropped', why: 'composed-echo' })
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
      trace('keydown', {
        ...keyFields,
        ...decisionLabel(decision),
        ...(decision.kind !== 'pass' ? { why: 'not-taken' } : { to: imeKey ? 'ime' : 'field' })
      })
      return
    }
    trace('keydown', { ...keyFields, ...decisionLabel(decision) })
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
  if (traced) {
    field.addEventListener('input', traceInput)
    field.addEventListener('compositionupdate', updateComposition)
    field.addEventListener('keyup', traceKeyUp)
    field.addEventListener('focus', traceFocus)
    field.addEventListener('blur', traceFocus)
  }
  return () => {
    field.removeEventListener('input', traceInput)
    field.removeEventListener('compositionupdate', updateComposition)
    field.removeEventListener('keyup', traceKeyUp)
    field.removeEventListener('focus', traceFocus)
    field.removeEventListener('blur', traceFocus)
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
