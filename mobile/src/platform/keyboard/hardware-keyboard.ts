import { useSyncExternalStore } from 'react'
import { currentSoftKeyboardHeight, subscribeSoftKeyboard } from './keyboard-occlusion'

/**
 * Whether a hardware keyboard is typing here. A shell that can see the keyboard connect says so
 * (`publishNativeHardwareKeyboard`); otherwise a keydown from a physical key while no on-screen
 * keyboard covers the page says so, until an on-screen keyboard opens. Either way a raised
 * on-screen keyboard wins, since then the key row is what types.
 */

// iPadOS keeps a shortcut bar (about 55–70 pt) over a hardware keyboard; the smallest on-screen
// keyboard is far taller.
export const SOFT_KEYBOARD_MIN_HEIGHT = 150

type HardwareKeyEvent = { readonly code: string; readonly key: string }

let nativeAttached: boolean | null = null
let typedAttached = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function softKeyboardRaised(): boolean {
  return currentSoftKeyboardHeight() >= SOFT_KEYBOARD_MIN_HEIGHT
}

/** The shell's own reading; null when the shell cannot tell, which leaves the keydown reading. */
export function publishNativeHardwareKeyboard(attached: boolean | null): void {
  if (nativeAttached === attached) {
    return
  }
  nativeAttached = attached
  emit()
}

/** A keydown the live field saw. On-screen keyboards report no physical key code. */
export function noteHardwareKeyEvent(event: HardwareKeyEvent): void {
  if (typedAttached || event.code === '' || event.code === 'Unidentified' || softKeyboardRaised()) {
    return
  }
  typedAttached = true
  emit()
}

export function isHardwareKeyboardAttached(): boolean {
  return (nativeAttached ?? typedAttached) && !softKeyboardRaised()
}

export function subscribeHardwareKeyboard(listener: () => void): () => void {
  listeners.add(listener)
  const onSoftKeyboard = (): void => {
    // An on-screen keyboard means the hardware one left, unless the shell still sees it.
    if (softKeyboardRaised() && typedAttached) {
      typedAttached = false
    }
    listener()
  }
  const unsubscribeSoftKeyboard = subscribeSoftKeyboard(onSoftKeyboard, onSoftKeyboard)
  return () => {
    listeners.delete(listener)
    unsubscribeSoftKeyboard()
  }
}

export function useHardwareKeyboardAttached(): boolean {
  return useSyncExternalStore(subscribeHardwareKeyboard, isHardwareKeyboardAttached, () => false)
}

/** Test seam: forget both readings. */
export function resetHardwareKeyboardForTests(): void {
  nativeAttached = null
  typedAttached = false
}
