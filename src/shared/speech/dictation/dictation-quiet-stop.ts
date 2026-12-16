import type { VoiceSettings } from '../speech-types'

/** Choices the Voice pane offers, in milliseconds; null never ends a dictation when the speaker goes quiet. */
export const QUIET_STOP_MS_CHOICES = [null, 800, 1200, 1600, 2000, 3000] as const

export const MIN_QUIET_STOP_MS = 600
export const MAX_QUIET_STOP_MS = 3000

/** Rounded to 100 ms and held to the range; null, missing and non-numbers mean off. */
export function normalizeQuietStopMs(saved: unknown): number | null {
  if (typeof saved !== 'number' || !Number.isFinite(saved)) {
    return null
  }
  const rounded = Math.round(saved / 100) * 100
  return Math.min(MAX_QUIET_STOP_MS, Math.max(MIN_QUIET_STOP_MS, rounded))
}

/** How long a phone waits after the speaker goes quiet before ending a tap-started dictation; null is off. */
export function quietStopMs(
  voice: Pick<VoiceSettings, 'mobileQuietStopMs'> | undefined
): number | null {
  return normalizeQuietStopMs(voice?.mobileQuietStopMs)
}
