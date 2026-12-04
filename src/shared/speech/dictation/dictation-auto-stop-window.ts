import type { VoiceSettings } from '../speech-types'

// How long a phone waits after the speaker goes quiet before ending a tap-started dictation by itself.
export const DEFAULT_AUTO_STOP_SILENCE_MS = 1600
export const MIN_AUTO_STOP_SILENCE_MS = 600
export const MAX_AUTO_STOP_SILENCE_MS = 3000

/** The saved window, rounded to whole 100 ms and held to the range; anything else (missing, not a number) is the default. */
export function autoStopSilenceMs(
  voice: Pick<VoiceSettings, 'mobileAutoStopSilenceMs'> | undefined
): number {
  const saved = voice?.mobileAutoStopSilenceMs
  if (typeof saved !== 'number' || !Number.isFinite(saved)) {
    return DEFAULT_AUTO_STOP_SILENCE_MS
  }
  const rounded = Math.round(saved / 100) * 100
  return Math.min(MAX_AUTO_STOP_SILENCE_MS, Math.max(MIN_AUTO_STOP_SILENCE_MS, rounded))
}
