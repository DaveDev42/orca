import { useSyncExternalStore } from 'react'

/**
 * Two small pieces of view state the terminal's hidden capture field shares with the dock while a
 * hardware keyboard types: the input method's marked text (shown in a chip, since the field itself
 * is out of sight; held in memory only, never traced) and whether the keyboard readout is open.
 */

let preedit = ''
let readoutOpen = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishLiveInputPreedit(text: string): void {
  if (preedit === text) {
    return
  }
  preedit = text
  emit()
}

export function useLiveInputPreedit(): string {
  return useSyncExternalStore(
    subscribe,
    () => preedit,
    () => ''
  )
}

export function toggleKeyboardReadout(): void {
  readoutOpen = !readoutOpen
  emit()
}

export function useKeyboardReadoutOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readoutOpen,
    () => false
  )
}

/** Test seam. */
export function resetKeyboardInputViewStateForTests(): void {
  preedit = ''
  readoutOpen = false
  listeners.clear()
}
