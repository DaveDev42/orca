import type { VoiceSettings } from '../speech-types'

// How long dictation waits after the speaker goes quiet before ending a tap-started dictation by itself.
// The phone and the desktop each have their own window, with the same range and default.
export const DEFAULT_AUTO_STOP_SILENCE_MS = 1600
export const MIN_AUTO_STOP_SILENCE_MS = 600
export const MAX_AUTO_STOP_SILENCE_MS = 3000

function windowMs(saved: unknown): number {
  if (typeof saved !== 'number' || !Number.isFinite(saved)) {
    return DEFAULT_AUTO_STOP_SILENCE_MS
  }
  const rounded = Math.round(saved / 100) * 100
  return Math.min(MAX_AUTO_STOP_SILENCE_MS, Math.max(MIN_AUTO_STOP_SILENCE_MS, rounded))
}

/** The phone's saved window, rounded to whole 100 ms and held to the range; anything else (missing, not a number) is the default. */
export function autoStopSilenceMs(
  voice: Pick<VoiceSettings, 'mobileAutoStopSilenceMs'> | undefined
): number {
  return windowMs(voice?.mobileAutoStopSilenceMs)
}

/** This computer's own window, read the same way. */
export function desktopAutoStopSilenceMs(
  voice: Pick<VoiceSettings, 'desktopAutoStopSilenceMs'> | undefined
): number {
  return windowMs(voice?.desktopAutoStopSilenceMs)
}

/** The desktop's switches, with the phone's defaults: auto-stop on, sending off; Enter in a terminal is its own switch, off. */
export type DesktopAutoStopSwitches = {
  autoStop: boolean
  /** A chat composer or comment box sends what it heard. */
  autoSend: boolean
  /** A terminal gets Enter after what it heard, which runs the line. */
  terminalEnter: boolean
}

export function desktopAutoStopSwitches(
  voice:
    | Pick<VoiceSettings, 'desktopAutoStop' | 'desktopAutoSend' | 'desktopTerminalAutoEnter'>
    | undefined
): DesktopAutoStopSwitches {
  return {
    autoStop: voice?.desktopAutoStop !== false,
    autoSend: voice?.desktopAutoSend === true,
    terminalEnter: voice?.desktopTerminalAutoEnter === true
  }
}
