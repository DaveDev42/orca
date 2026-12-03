/**
 * A ring of hardware-keyboard trace lines (state, layout and key classes; never typed text) for the
 * page's terminal input, shipped to the connected desktop like the audio trace so a run on the iPad
 * leaves a readable `mobile-keyboard-trace.ndjson` on the host.
 *
 * Privacy: lines carry named keys and control sequences, lengths and flags only. A printable key's
 * `code` is reported as `print` unless Ctrl, Option or Cmd is held (a chord names a command, not
 * text), and `key`, field text, composition text and pasted text are never recorded.
 */

// The fork's switch. Upstream-shaped code would ship this off; the fork turns it on so Dave's runs
// leave a trace without a setting to find first.
export const MOBILE_KEYBOARD_TRACE_ENABLED = true

const RING_LINES = 2000
const MAX_LINE_CHARS = 600

export type KeyboardTraceLine = { ms: number; step: number; text: string }
export type KeyboardTraceRead = {
  boot: string
  lastStep: number
  dropped: number
  lines: readonly KeyboardTraceLine[]
}

// JSON-serializable readings; callers pass lengths, flags, named keys and rects, never text.
export type KeyboardTraceFields = Readonly<Record<string, unknown>>

const boot = `kb-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`
const ring: KeyboardTraceLine[] = []
let step = 0
let dropped = 0
let enabled = MOBILE_KEYBOARD_TRACE_ENABLED
const listeners = new Set<() => void>()

/** Named physical keys stay; letters, digits and punctuation become `print` unless a chord holds them. */
export function traceKeyCode(
  code: string,
  modifiers: { ctrl: boolean; alt: boolean; meta: boolean }
): string {
  if (code === '') {
    return ''
  }
  const printable =
    /^(Key[A-Z]|Digit\d|Numpad\d|Space|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|IntlBackslash|IntlRo|IntlYen|NumpadDecimal|NumpadAdd|NumpadSubtract|NumpadMultiply|NumpadDivide)$/.test(
      code
    )
  if (printable && !modifiers.ctrl && !modifiers.alt && !modifiers.meta) {
    return code === 'Space' ? 'Space' : 'print'
  }
  return code.slice(0, 32)
}

/** A control payload as a short name (DEL, ESC, CSI A, ^C), never its text when printable. */
export function traceSequenceName(bytes: string): string {
  const named: Readonly<Record<string, string>> = {
    '\x7f': 'DEL',
    '\x08': 'BS',
    '\x1b': 'ESC',
    '\r': 'CR',
    '\n': 'LF',
    '\t': 'TAB',
    '\x1b[Z': 'CSI Z'
  }
  if (named[bytes] !== undefined) {
    return named[bytes]
  }
  if (bytes.length === 1) {
    const code = bytes.charCodeAt(0)
    if (code < 0x20) {
      return `^${String.fromCharCode(code + 0x40)}`
    }
    return 'text'
  }
  if (bytes.startsWith('\x1b[') || bytes.startsWith('\x1bO')) {
    // CSI and SS3 bodies are digits, separators and one final letter or tilde: no typed text.
    // eslint-disable-next-line no-control-regex -- terminal escape sequences
    return /^\x1b[[O][0-9;:?<>=]*[A-Za-z~^$@]$/.test(bytes)
      ? `${bytes[1] === '[' ? 'CSI' : 'SS3'} ${bytes.slice(2)}`
      : `esc-seq(${bytes.length})`
  }
  if (bytes.startsWith('\x1b') && bytes.length === 2) {
    const next = bytes.charCodeAt(1)
    return next === 0x7f
      ? 'ESC DEL'
      : next < 0x20
        ? `ESC ^${String.fromCharCode(next + 0x40)}`
        : 'ESC+key'
  }
  return `bytes(${bytes.length})`
}

export function isKeyboardTraceEnabled(): boolean {
  return enabled
}

export function setKeyboardTraceEnabled(next: boolean): void {
  enabled = next
}

export function traceKeyboard(event: string, fields: KeyboardTraceFields = {}): void {
  if (!enabled) {
    return
  }
  let text = JSON.stringify({ e: event, ...fields })
  if (text.length > MAX_LINE_CHARS) {
    text = `${text.slice(0, MAX_LINE_CHARS - 1)}…`
  }
  step += 1
  ring.push({ ms: Date.now(), step, text })
  if (ring.length > RING_LINES) {
    ring.shift()
    dropped += 1
  }
  for (const listener of listeners) {
    listener()
  }
}

/** Lines after `afterStep`, oldest first; `limit` 0 means all. */
export function readKeyboardTrace(afterStep: number, limit: number): KeyboardTraceRead {
  const after = ring.filter((line) => line.step > afterStep)
  return {
    boot,
    lastStep: step,
    dropped,
    lines: limit > 0 ? after.slice(0, limit) : after
  }
}

/** Fires on every new line, for the flush scheduler. */
export function subscribeKeyboardTrace(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test seam. */
export function resetKeyboardTraceForTests(): void {
  ring.length = 0
  step = 0
  dropped = 0
  enabled = MOBILE_KEYBOARD_TRACE_ENABLED
  listeners.clear()
}
