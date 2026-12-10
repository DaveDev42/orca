import { useEffect } from 'react'

// A composer taking focus, or a mic showing, is the earliest sign of a dictation. The live dictation hook registers what
// to warm (the recognizer, never the audio session or the microphone) and the composer calls prewarm from its focus
// handler and a mic when it appears.
let warm: (() => void) | null = null

export function registerMobileDictationPrewarm(prewarm: () => void): () => void {
  warm = prewarm
  return () => {
    if (warm === prewarm) {
      warm = null
    }
  }
}

export function prewarmMobileDictation(): void {
  try {
    warm?.()
  } catch {
    // Warming is best effort; the tap does the real work.
  }
}

/** Warms once when a usable mic appears (and again when it becomes usable); the phone lets an unused warm-up go. */
export function usePrewarmWhenMicShown(usable: boolean): void {
  useEffect(() => {
    if (usable) {
      prewarmMobileDictation()
    }
  }, [usable])
}
