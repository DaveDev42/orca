import { useSyncExternalStore } from 'react'
import { currentSoftKeyboardHeight, subscribeSoftKeyboard } from './keyboard-occlusion'
import { traceKeyboard } from './keyboard-trace'

/**
 * Whether a hardware keyboard is typing here. Evidence for it: the shell seeing a keyboard connect
 * (`publishNativeHardwareKeyboard(true)`), or a keydown carrying a physical key `code`. Evidence
 * against it: the shell seeing the keyboard disconnect, a keydown with no physical code (an
 * on-screen key), or the on-screen keyboard frame growing tall after no physical key for a moment.
 *
 * The occlusion height alone never vetoes the mode: an iPad with a hardware keyboard reports the
 * shortcut bar (or its floating pill), and a shell may report a frame that is mostly off screen,
 * so only a change to a tall frame while nothing physical is typing counts as an on-screen keyboard.
 * A shell's `false` at window entry is not a disconnect either: GameController may not know the
 * keyboard until its first key, so only a true→false move clears keydown evidence.
 */

// iPadOS keeps a shortcut bar (about 55–70 pt) over a hardware keyboard; the smallest on-screen
// keyboard is far taller.
export const SOFT_KEYBOARD_MIN_HEIGHT = 150
// A tall frame this soon after a physical key is the shortcut bar resizing, not an on-screen keyboard.
const PHYSICAL_KEY_GRACE_MS = 1000

type HardwareKeyEvent = { readonly code: string; readonly key: string }

export type HardwareKeyboardDiagnostics = {
  readonly attached: boolean
  readonly native: boolean | null
  readonly typed: boolean
  readonly softOverride: boolean
  readonly lastReason: string
  readonly lastPhysicalKeyAgoMs: number | null
  readonly softKeyboardHeight: number
}

let nativeAttached: boolean | null = null
let typedAttached = false
// A real on-screen keyboard is up even though a hardware keyboard was seen.
let softOverride = false
let lastPhysicalKeyAt = Number.NEGATIVE_INFINITY
let lastSoftHeight = 0
let lastReason = 'start'
let attachedSnapshot = false
let observingSoftKeyboard = false
let now: () => number = () => Date.now()
const listeners = new Set<() => void>()

function computeAttached(): boolean {
  return (nativeAttached === true || typedAttached) && !softOverride
}

function settle(reason: string): void {
  const next = computeAttached()
  if (next === attachedSnapshot) {
    return
  }
  attachedSnapshot = next
  lastReason = reason
  traceKeyboard(next ? 'mode-enter' : 'mode-leave', {
    reason,
    native: nativeAttached,
    typed: typedAttached,
    softOverride,
    occlusion: Math.round(currentSoftKeyboardHeight())
  })
  for (const listener of listeners) {
    listener()
  }
}

function observeSoftKeyboard(): void {
  if (observingSoftKeyboard) {
    return
  }
  observingSoftKeyboard = true
  lastSoftHeight = currentSoftKeyboardHeight()
  const read = (): void => {
    const height = currentSoftKeyboardHeight()
    const grewTall = lastSoftHeight < SOFT_KEYBOARD_MIN_HEIGHT && height >= SOFT_KEYBOARD_MIN_HEIGHT
    traceKeyboard('occlusion', { from: Math.round(lastSoftHeight), to: Math.round(height) })
    lastSoftHeight = height
    if (grewTall && now() - lastPhysicalKeyAt > PHYSICAL_KEY_GRACE_MS) {
      typedAttached = false
      softOverride = true
      settle('soft-frame')
    }
  }
  subscribeSoftKeyboard(read, read)
}

/** The shell's own reading; null when the shell cannot tell. */
export function publishNativeHardwareKeyboard(attached: boolean | null): void {
  if (nativeAttached === attached) {
    return
  }
  const wasAttached = nativeAttached === true
  nativeAttached = attached
  traceKeyboard(attached === true ? 'native-connect' : 'native-disconnect', { native: attached })
  if (attached === true) {
    softOverride = false
    settle('native-connect')
    return
  }
  if (wasAttached) {
    typedAttached = false
    settle('native-disconnect')
  }
}

/** A keydown the live field saw. On-screen keyboards report no physical key code. */
export function noteHardwareKeyEvent(event: HardwareKeyEvent): void {
  observeSoftKeyboard()
  const physical = event.code !== '' && event.code !== 'Unidentified'
  if (physical) {
    lastPhysicalKeyAt = now()
    typedAttached = true
    softOverride = false
    settle('physical-keydown')
    return
  }
  // An input method reports its own keys as `Process`; that says nothing about the keyboard.
  if (event.key === 'Process' || event.key === 'Unidentified' || event.key === 'Dead') {
    return
  }
  if (now() - lastPhysicalKeyAt > PHYSICAL_KEY_GRACE_MS && nativeAttached !== true) {
    typedAttached = false
    softOverride = true
    settle('soft-keydown')
  }
}

export function isHardwareKeyboardAttached(): boolean {
  return attachedSnapshot
}

export function subscribeHardwareKeyboard(listener: () => void): () => void {
  observeSoftKeyboard()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useHardwareKeyboardAttached(): boolean {
  return useSyncExternalStore(subscribeHardwareKeyboard, isHardwareKeyboardAttached, () => false)
}

export function hardwareKeyboardDiagnostics(): HardwareKeyboardDiagnostics {
  return {
    attached: attachedSnapshot,
    native: nativeAttached,
    typed: typedAttached,
    softOverride,
    lastReason,
    lastPhysicalKeyAgoMs: Number.isFinite(lastPhysicalKeyAt)
      ? Math.round(now() - lastPhysicalKeyAt)
      : null,
    softKeyboardHeight: Math.round(currentSoftKeyboardHeight())
  }
}

/** Test seam: forget every reading, optionally with a fake clock. */
export function resetHardwareKeyboardForTests(clock?: () => number): void {
  nativeAttached = null
  typedAttached = false
  softOverride = false
  lastPhysicalKeyAt = Number.NEGATIVE_INFINITY
  lastSoftHeight = 0
  lastReason = 'start'
  attachedSnapshot = false
  observingSoftKeyboard = false
  now = clock ?? (() => Date.now())
}
