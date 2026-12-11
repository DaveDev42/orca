import { isHardwareKeyboardAttached } from '../../platform/keyboard/hardware-keyboard'
import { traceKeyboard, traceKeyCode } from '../../platform/keyboard/keyboard-trace'
import { focusTargetKind } from '../../platform/keyboard/keyboard-focus-trace'

/**
 * Fork (hardware-keyboard): a hardware key the page receives while the terminal is the active
 * surface but focus sits on something that is not a text field (a toolbar button after a tap, the
 * body after a blur) goes to the terminal's live field instead of being dropped. The field takes
 * focus inside the key event, so the next keys land in it directly; this key is replayed on it.
 */

type StrayKeyRedirectOptions = {
  /** The terminal's live field, when one is mounted for the active terminal. */
  readonly field: () => HTMLElement | null
  /** Whether the terminal can take input now (connected, active handle, send allowed). */
  readonly active: () => boolean
}

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'Fn'
])

// Keys a focused button or link acts on itself; they stay with it.
const ACTIVATION_KEYS = new Set(['Enter', ' ', 'Tab'])

function isTextEntry(target: Element): boolean {
  const tag = target.tagName.toLowerCase()
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

function isActivatable(target: Element): boolean {
  return target.closest('button, a[href], [role="button"], [role="tab"], [role="link"]') !== null
}

function isLiveField(node: HTMLElement | null): node is HTMLInputElement | HTMLTextAreaElement {
  return (
    (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
    node.isConnected &&
    node.getClientRects().length > 0
  )
}

/** Whether a document keydown should move to the live field; exported for tests. */
export function shouldRedirectStrayKey(event: KeyboardEvent, field: HTMLElement | null): boolean {
  if (event.defaultPrevented || event.metaKey || event.isComposing) {
    return false
  }
  if (MODIFIER_CODES.has(event.code) || !isLiveField(field)) {
    return false
  }
  const target = event.target
  if (target === field) {
    return false
  }
  if (
    target instanceof Element &&
    target !== document.body &&
    target !== document.documentElement
  ) {
    if (isTextEntry(target) || target.closest('[role="dialog"], [aria-modal="true"]') !== null) {
      return false
    }
    if (ACTIVATION_KEYS.has(event.key) && isActivatable(target)) {
      return false
    }
  }
  return true
}

function insertPrintable(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto =
    field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  const end = field.value.length
  const next =
    field.value.slice(0, field.selectionStart ?? end) +
    text +
    field.value.slice(field.selectionEnd ?? end)
  // The native setter, so the field's controlled-value tracking sees the change as typing.
  setValue?.call(field, next)
  field.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })
  )
}

/** Installs the capture listener on the document; returns the uninstall. */
export function installTerminalStrayKeyRedirect(
  doc: Document,
  { field, active }: StrayKeyRedirectOptions
): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isHardwareKeyboardAttached() || !active()) {
      return
    }
    const live = field()
    if (!shouldRedirectStrayKey(event, live) || !isLiveField(live)) {
      return
    }
    const from = focusTargetKind(event.target)
    live.focus()
    // The field's own key handling (terminal chords, Escape, arrows, Ctrl letters) sees the key.
    const replay = new KeyboardEvent('keydown', {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      bubbles: true,
      cancelable: true
    })
    live.dispatchEvent(replay)
    let handled = replay.defaultPrevented ? 'chord' : 'none'
    if (
      !replay.defaultPrevented &&
      Array.from(event.key).length === 1 &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      insertPrintable(live, event.key)
      handled = 'text'
    }
    traceKeyboard('stray-key-redirect', {
      code: traceKeyCode(event.code, {
        ctrl: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey
      }),
      from,
      handled
    })
    if (handled !== 'none') {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  doc.addEventListener('keydown', onKeyDown, true)
  return () => doc.removeEventListener('keydown', onKeyDown, true)
}
