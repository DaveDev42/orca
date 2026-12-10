import {
  pc101CharacterForCode,
  terminalCommandEditingInput,
  terminalOptionWordEditingInput
} from '../../../../src/shared/terminal/input/terminal-mac-editing-input'
import { getTerminalLiveSpecialKeyId } from '../live-input/terminal-live-input'
import type { TerminalLiveAccessoryInput } from '../live-input/terminal-live-accessory-input'
import { buildTerminalShortcutKey } from './terminal-accessory-keys'
import { createTerminalKeyChordInput } from './terminal-key-chord-input'

/**
 * A hardware-keyboard key on the live-input field, mapped the way Orca's desktop terminal maps it on
 * a Mac (src/renderer/.../terminal-shortcut-policy.ts): the page is where an iPad keyboard types, so
 * Esc, Ctrl, Option, Cmd and the editing keys reach vim, Claude Code and the shell with the bytes a
 * MacBook would send. Option is Meta, the desktop's default for a US layout.
 */

export type TerminalHardwareKeyEvent = {
  readonly key: string
  readonly code: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
  readonly repeat: boolean
  readonly altGraph: boolean
}

export type TerminalHardwareKeyCommand =
  | 'paste'
  | 'clear'
  | 'selectAll'
  | 'scrollToTop'
  | 'scrollToBottom'

export type TerminalHardwareKeyContext = {
  readonly os: string
  /** A hardware keyboard is attached: editing keys go to the terminal, never to the field. */
  readonly hardwareKeyboard: boolean
  /** An input method holds marked text, or the key is one it processed. */
  readonly composing: boolean
  /** The marked text is Hangul, which a Korean input method commits on any key that is not a jamo. */
  readonly hangulComposition: boolean
}

export type TerminalHardwareKeyDecision =
  /** The field, the input method or the system takes the key. */
  | { readonly kind: 'pass' }
  /** Swallowed with nothing sent: a held key repeating a one-shot command. */
  | { readonly kind: 'consume' }
  | { readonly kind: 'send'; readonly input: TerminalLiveAccessoryInput }
  | { readonly kind: 'command'; readonly command: TerminalHardwareKeyCommand }

const PASS: TerminalHardwareKeyDecision = { kind: 'pass' }

/** Keys the field edits itself while it holds text and no hardware keyboard is attached. */
const FIELD_EDITING_KEYS = new Set([
  'Backspace',
  'Delete',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End'
])

/** Named keys by physical code, for the `Process` / `Unidentified` keydowns an input method reports. */
const NAMED_KEY_BY_CODE: Readonly<Record<string, string>> = {
  Escape: 'Escape',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown'
}

const COMMAND_BY_LETTER: Readonly<Record<string, TerminalHardwareKeyCommand>> = {
  v: 'paste',
  k: 'clear',
  a: 'selectAll'
}

export function isHangulText(text: string): boolean {
  const last = Array.from(text).at(-1)
  const codePoint = last?.codePointAt(0) ?? 0
  return (
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0x3131 && codePoint <= 0x318e) ||
    (codePoint >= 0x1100 && codePoint <= 0x11ff) ||
    (codePoint >= 0xa960 && codePoint <= 0xa97f) ||
    (codePoint >= 0xd7b0 && codePoint <= 0xd7ff)
  )
}

function keyName(event: TerminalHardwareKeyEvent): string {
  if (event.key === 'Process' || event.key === 'Unidentified' || event.key === '') {
    return NAMED_KEY_BY_CODE[event.code] ?? pc101CharacterForCode(event.code) ?? event.key
  }
  return event.key
}

/** The character a Ctrl or Option chord names: the physical key when the layout or IME typed another. */
function chordCharacter(key: string, event: TerminalHardwareKeyEvent, os: string): string {
  const physical = pc101CharacterForCode(event.code)
  // Option composes (å, ∂, dead keys) on Apple layouts; as Meta it names the key, like desktop's layout map.
  if (os === 'ios' && event.altKey && physical !== undefined) {
    return physical
  }
  // Hangul or another script under Ctrl still means the Latin key (desktop's non-Latin control chord).
  const ascii = key.length === 1 && key >= ' ' && key <= '~'
  return ascii || physical === undefined ? key : physical
}

// No local edit: a key the binding takes goes to the terminal, and the field restarts empty behind it.
function send(input: TerminalLiveAccessoryInput | null): TerminalHardwareKeyDecision {
  if (!input) {
    return PASS
  }
  return {
    kind: 'send',
    input: {
      bytes: input.bytes,
      ...(input.variants ? { variants: input.variants } : {}),
      endsFieldSession: true
    }
  }
}

function sendKeepingField(input: TerminalLiveAccessoryInput | null): TerminalHardwareKeyDecision {
  return input ? { kind: 'send', input: { bytes: input.bytes } } : PASS
}

function bytesOf(key: string, ctrl: boolean, alt: boolean, shift: boolean): string | null {
  const modifiers: ('ctrl' | 'alt' | 'shift')[] = []
  if (ctrl) {
    modifiers.push('ctrl')
  }
  if (alt) {
    modifiers.push('alt')
  }
  if (shift) {
    modifiers.push('shift')
  }
  return buildTerminalShortcutKey({ key, modifiers })?.bytes ?? null
}

function resolveCommandChord(
  key: string,
  event: TerminalHardwareKeyEvent
): TerminalHardwareKeyDecision {
  if (event.ctrlKey || event.altKey) {
    return PASS
  }
  if (!event.shiftKey) {
    const editing = terminalCommandEditingInput(key)
    if (editing) {
      return send({ bytes: editing })
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      return { kind: 'command', command: key === 'ArrowUp' ? 'scrollToTop' : 'scrollToBottom' }
    }
    const letter = pc101CharacterForCode(event.code) ?? key.toLowerCase()
    const command = COMMAND_BY_LETTER[letter]
    if (command) {
      return event.repeat ? { kind: 'consume' } : { kind: 'command', command }
    }
  }
  // Cmd+C, Cmd+W, Cmd+1–9, Cmd+J and the rest stay with the system and the shell's key commands.
  return PASS
}

/** Option+⌫/⌦/←/→ word editing, with xterm's native form where desktop leaves the key to xterm. */
function resolveOptionWordEditing(
  key: string,
  event: TerminalHardwareKeyEvent,
  os: string
): TerminalHardwareKeyDecision | null {
  if (!event.altKey || event.ctrlKey || event.shiftKey || event.code.startsWith('Numpad')) {
    return null
  }
  const fallback = terminalOptionWordEditingInput(key)
  const specialKey = getTerminalLiveSpecialKeyId(key)
  // Option+⌦ is ESC d only on a Mac; elsewhere desktop keeps xterm's CSI 3;3~.
  if (!fallback || !specialKey || (key === 'Delete' && os !== 'ios')) {
    return null
  }
  const native = bytesOf(specialKey, false, true, false)
  if (native === null) {
    return null
  }
  const arrow = key === 'ArrowLeft' || key === 'ArrowRight'
  return send({
    bytes: fallback,
    variants: {
      kitty: native,
      ...(arrow ? { windowsHost: native } : {}),
      ...(key === 'Delete' ? { altScreen: native } : {})
    }
  })
}

/** Ctrl+←/→ off a Mac: readline word motion, as desktop sends it on Linux and Windows. */
function resolveCtrlWordMotion(
  key: string,
  event: TerminalHardwareKeyEvent,
  os: string
): TerminalHardwareKeyDecision | null {
  if (
    os === 'ios' ||
    !event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    (key !== 'ArrowLeft' && key !== 'ArrowRight')
  ) {
    return null
  }
  const native = bytesOf(getTerminalLiveSpecialKeyId(key) ?? key, true, false, false)
  return send({
    bytes: terminalOptionWordEditingInput(key) ?? '',
    variants: native === null ? undefined : { kitty: native, windowsHost: native }
  })
}

function composingOwnsKey(
  key: string,
  event: TerminalHardwareKeyEvent,
  context: TerminalHardwareKeyContext
): boolean {
  const modified = event.ctrlKey || event.altKey || event.metaKey
  // Backspace takes a jamo off the syllable, and Return reaches the field's submit, which commits first.
  if (!modified && (key === 'Backspace' || key === 'Delete' || key === 'Enter')) {
    return true
  }
  // Typing continues the word.
  if (!modified && Array.from(key).length === 1) {
    return true
  }
  // Japanese and Chinese input methods use Esc, Tab and the arrows to pick and confirm candidates.
  return !context.hangulComposition
}

export function resolveTerminalHardwareKey(
  event: TerminalHardwareKeyEvent,
  context: TerminalHardwareKeyContext
): TerminalHardwareKeyDecision {
  if (event.altGraph) {
    return PASS
  }
  const key = keyName(event)
  if (context.composing && composingOwnsKey(key, event, context)) {
    return PASS
  }
  if (event.metaKey) {
    return context.os === 'ios' ? resolveCommandChord(key, event) : PASS
  }
  const word = resolveOptionWordEditing(key, event, context.os)
  if (word) {
    return word
  }
  const ctrlWord = resolveCtrlWordMotion(key, event, context.os)
  if (ctrlWord) {
    return ctrlWord
  }
  const plain = !event.ctrlKey && !event.altKey && !event.shiftKey
  if (key === 'Enter') {
    // Return and Ctrl+Shift+Return submit through the field, which commits held text first.
    if (plain || (event.ctrlKey && event.shiftKey)) {
      return PASS
    }
    return send(
      createTerminalKeyChordInput({
        key: 'enter',
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey
      })
    )
  }
  const specialKey = getTerminalLiveSpecialKeyId(key)
  if (specialKey) {
    // Backspace never ends the field's session, with or without a hardware keyboard: while the
    // field holds text the field deletes one character and the mirror sends one DEL for it, so the
    // field and the terminal stay the same line; once it is empty onKeyPress sends the DEL itself.
    if (key === 'Backspace' && !event.ctrlKey && !event.altKey) {
      return PASS
    }
    // Without a hardware keyboard the field edits its own text; onKeyPress forwards the key once it is empty.
    if (plain && FIELD_EDITING_KEYS.has(key) && !context.hardwareKeyboard) {
      return PASS
    }
    const input = createTerminalKeyChordInput({
      key: specialKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey
    })
    // Forward delete takes what follows the cursor, which the field's text never covers, so the
    // field keeps its text and its mirror stays true.
    return plain && key === 'Delete' ? sendKeepingField(input) : send(input)
  }
  if (!event.ctrlKey && !event.altKey) {
    return PASS
  }
  // Option's dead keys (´ on E, ˆ on I) report Dead; as Meta they still name their key.
  const character = chordCharacter(key, event, context.os)
  if (Array.from(character).length !== 1) {
    return PASS
  }
  return send(
    createTerminalKeyChordInput({
      key: character,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey
    })
  )
}
