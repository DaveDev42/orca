// The shell session's hardware-keyboard listeners, kept out of bridge-client-shell-session.ts so that file stays
// inside its line budget.
export type HardwareKeyboardListener = (attached: boolean | null) => void

export function createHardwareKeyboardListeners(): {
  notify: (moved: boolean, attached: boolean | null) => void
  add: (listener: HardwareKeyboardListener) => () => void
} {
  const listeners = new Set<HardwareKeyboardListener>()
  return {
    notify: (moved, attached) => {
      if (!moved) {
        return
      }
      for (const listener of listeners) {
        listener(attached)
      }
    },
    add: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
