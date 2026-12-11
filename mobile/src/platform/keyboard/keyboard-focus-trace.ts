import { traceKeyboard, traceKeyCode } from './keyboard-trace'

/**
 * Where keys and focus go on the page, for the hardware-keyboard trace: every keydown the document
 * sees (its key class and the kind of element it was aimed at) and every focus move between kinds
 * of element. The terminal's live field traces its own keys; this shows the keys and taps that
 * never reach it. Lines carry element kinds and key classes only, never text.
 */

/** A short, text-free name for the element a key or focus lands on. */
export function focusTargetKind(target: EventTarget | null): string {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return target === null ? 'none' : 'other'
  }
  const tag = target.tagName.toLowerCase()
  if (tag === 'body' || tag === 'html') {
    return tag
  }
  const label = target.getAttribute('aria-label')
  if (label === 'Live terminal input') {
    return 'live-field'
  }
  if (target.closest('.orca-terminal-document-host') !== null) {
    return `terminal-${tag}`
  }
  if (tag === 'input' || tag === 'textarea' || target.hasAttribute('contenteditable')) {
    return `field-${tag}`
  }
  return tag
}

const MAX_DOC_KEYS = 40
// Keys that do reach the live field, counted at the document: they show the page holds key input
// even when the field's own trace stays silent.
const MAX_LIVE_KEYS = 20

let started = false

/** Starts the document-level lines once; returns nothing to stop, the page lives as long as they do. */
export function startKeyboardFocusTrace(doc: Document | undefined = globalThis.document): void {
  if (started || doc === undefined) {
    return
  }
  started = true
  // A run of keys aimed away from the live field is the evidence; cap it so a long session stays short.
  let docKeys = 0
  let liveKeys = 0
  doc.addEventListener(
    'keydown',
    (event) => {
      const target = focusTargetKind(event.target)
      if (target === 'live-field') {
        if (event.isTrusted && liveKeys < MAX_LIVE_KEYS) {
          liveKeys += 1
          traceKeyboard('live-keydown', {
            code: traceKeyCode(event.code, {
              ctrl: event.ctrlKey,
              alt: event.altKey,
              meta: event.metaKey
            }),
            hasFocus: doc.hasFocus()
          })
        }
        return
      }
      if (docKeys >= MAX_DOC_KEYS) {
        return
      }
      docKeys += 1
      traceKeyboard('doc-keydown', {
        code: traceKeyCode(event.code, {
          ctrl: event.ctrlKey,
          alt: event.altKey,
          meta: event.metaKey
        }),
        target,
        active: focusTargetKind(doc.activeElement),
        hasFocus: doc.hasFocus()
      })
    },
    true
  )
  doc.addEventListener(
    'focusin',
    (event) => {
      traceKeyboard('focus-in', { target: focusTargetKind(event.target) })
    },
    true
  )
  doc.addEventListener(
    'focusout',
    (event) => {
      traceKeyboard('focus-out', {
        target: focusTargetKind(event.target),
        to: focusTargetKind(event.relatedTarget)
      })
    },
    true
  )
}

/** A terminal tap and what the page did with it. */
export function traceTerminalTapFocus(fields: {
  readonly stage: 'tap' | 'focus-call' | 'focus-result'
  readonly [key: string]: unknown
}): void {
  const doc = globalThis.document
  traceKeyboard('terminal-focus', {
    ...fields,
    ...(doc === undefined
      ? {}
      : { active: focusTargetKind(doc.activeElement), hasFocus: doc.hasFocus() })
  })
}

/** Test seam. */
export function resetKeyboardFocusTraceForTests(): void {
  started = false
}
