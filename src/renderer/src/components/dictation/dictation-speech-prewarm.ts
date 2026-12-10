import { useAppStore } from '@/store'

// The phone warms its recognizer when a composer takes focus; the desktop re-warms its on-device model the
// same way, so a model the idle timer unloaded is loading before the first word. Window focus already does it.
const MIN_INTERVAL_MS = 30_000
let lastAt = Number.NEGATIVE_INFINITY

/** Asks the app to load the selected model, at most twice a minute and only with dictation on. */
export function prewarmDictationOnFocus(now = performance.now()): boolean {
  const voice = useAppStore.getState().settings?.voice
  if (!voice?.enabled || !voice.sttModel || now - lastAt < MIN_INTERVAL_MS) {
    return false
  }
  lastAt = now
  try {
    void window.api.speech.prewarm().catch(() => undefined)
  } catch {
    // No preload bridge (a test, or a window without it): nothing to warm.
  }
  return true
}

/** For tests. */
export function resetDictationPrewarmClock(): void {
  lastAt = Number.NEGATIVE_INFINITY
}
