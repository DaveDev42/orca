import { useSyncExternalStore } from 'react'
import { currentSoftKeyboardHeight, subscribeSoftKeyboard } from './keyboard-occlusion'
import { traceKeyboard } from './keyboard-trace'

/**
 * Whether a hardware keyboard is typing here.
 *
 * Enter: the shell sees a keyboard connected, or a keydown with a physical `code` arrives while the
 * occlusion is no taller than the hardware keyboard's shortcut bar.
 * Leave: at once when the occlusion is taller than that (unless the shell sees a keyboard), on the
 * shell's disconnect, or on an on-screen keydown a moment after the last physical one.
 *
 * A `code` alone proves nothing: iOS's on-screen keyboard reports real codes for some keys (the
 * first Latin letter, Return), so a keydown under a tall on-screen keyboard is never evidence.
 */

// Above the iPad shortcut bar (about 55–70 pt, its floating pill less) and well below the smallest
// on-screen keyboard (an iPhone's measures 328 pt with its bar). One number for entering and leaving.
export const HARDWARE_KEYBOARD_MAX_OCCLUSION = 140
// An on-screen keydown this soon after a physical key is an input method's, not a sign it left.
const PHYSICAL_KEY_GRACE_MS = 1000

type HardwareKeyEvent = { readonly code: string; readonly key: string }

export type HardwareKeyboardDiagnostics = {
  readonly attached: boolean
  readonly native: boolean | null
  readonly typed: boolean
  readonly lastReason: string
  readonly lastPhysicalKeyAgoMs: number | null
  readonly softKeyboardHeight: number
  readonly threshold: number
}

let nativeAttached: boolean | null = null
// A physical keydown arrived under a short occlusion, and nothing has disproved it since.
let typedAttached = false
let lastPhysicalKeyAt = Number.NEGATIVE_INFINITY
let lastReason = 'start'
let attachedSnapshot = false
let observingSoftKeyboard = false
let now: () => number = () => Date.now()
const listeners = new Set<() => void>()

function occlusionTall(height: number): boolean {
  return height > HARDWARE_KEYBOARD_MAX_OCCLUSION
}

function settle(reason: string, code?: string): void {
  const occlusion = currentSoftKeyboardHeight()
  if (occlusionTall(occlusion)) {
    // An on-screen keyboard is up; whatever was typed came from it.
    typedAttached = false
  }
  const next = nativeAttached === true || typedAttached
  if (next === attachedSnapshot) {
    return
  }
  attachedSnapshot = next
  lastReason = reason
  traceKeyboard(next ? 'mode-enter' : 'mode-leave', {
    reason,
    native: nativeAttached,
    typed: typedAttached,
    occlusion: Math.round(occlusion),
    threshold: HARDWARE_KEYBOARD_MAX_OCCLUSION,
    ...(code === undefined ? {} : { code })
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
  let lastHeight = currentSoftKeyboardHeight()
  const read = (): void => {
    const height = currentSoftKeyboardHeight()
    traceKeyboard('occlusion', { from: Math.round(lastHeight), to: Math.round(height) })
    lastHeight = height
    settle(occlusionTall(height) ? 'tall-occlusion' : 'occlusion')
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
  if (attached !== true && wasAttached) {
    typedAttached = false
  }
  settle(attached === true ? 'native-connect' : 'native-disconnect')
}

/** A keydown the live field saw. */
export function noteHardwareKeyEvent(event: HardwareKeyEvent): void {
  observeSoftKeyboard()
  const physical = event.code !== '' && event.code !== 'Unidentified'
  const traceCode = physical ? 'physical' : 'none'
  if (physical) {
    lastPhysicalKeyAt = now()
    // Only a short occlusion lets a code count; settle() drops it again under a tall one.
    if (!occlusionTall(currentSoftKeyboardHeight())) {
      typedAttached = true
    }
    settle('physical-keydown', traceCode)
    return
  }
  // An input method reports its own keys as `Process`; that says nothing about the keyboard.
  if (event.key === 'Process' || event.key === 'Unidentified' || event.key === 'Dead') {
    return
  }
  if (now() - lastPhysicalKeyAt > PHYSICAL_KEY_GRACE_MS) {
    typedAttached = false
    settle('soft-keydown', traceCode)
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
    lastReason,
    lastPhysicalKeyAgoMs: Number.isFinite(lastPhysicalKeyAt)
      ? Math.round(now() - lastPhysicalKeyAt)
      : null,
    softKeyboardHeight: Math.round(currentSoftKeyboardHeight()),
    threshold: HARDWARE_KEYBOARD_MAX_OCCLUSION
  }
}

/** Test seam: forget every reading, optionally with a fake clock. */
export function resetHardwareKeyboardForTests(clock?: () => number): void {
  nativeAttached = null
  typedAttached = false
  lastPhysicalKeyAt = Number.NEGATIVE_INFINITY
  lastReason = 'start'
  attachedSnapshot = false
  observingSoftKeyboard = false
  now = clock ?? (() => Date.now())
}
