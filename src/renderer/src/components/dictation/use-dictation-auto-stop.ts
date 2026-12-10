import { useEffect, useEffectEvent } from 'react'
import type { VoiceSettings } from '../../../../shared/speech/speech-types'
import {
  desktopAutoStopSilenceMs,
  desktopAutoStopSwitches
} from '../../../../shared/speech/dictation/dictation-auto-stop-window'

type OnSpeechEnd = (listener: () => void, silenceMs?: number) => () => void

/**
 * A tap-started dictation ends by itself a moment after the speaker stops talking, as on the phone.
 * A held key or mic button is never cut off: Hold mode is not watched, and Auto mode's hold counts as talking.
 */
export function useDictationAutoStop(
  recording: boolean,
  voice: VoiceSettings | undefined,
  onSpeechEnd: OnSpeechEnd,
  isHolding: () => boolean,
  onQuiet: () => void
): void {
  const watching =
    recording && voice?.dictationMode !== 'hold' && desktopAutoStopSwitches(voice).autoStop
  const silenceMs = desktopAutoStopSilenceMs(voice)
  const quiet = useEffectEvent(() => {
    if (!isHolding()) {
      onQuiet()
    }
  })
  useEffect(() => {
    if (!watching) {
      return
    }
    return onSpeechEnd(() => quiet(), silenceMs)
  }, [watching, silenceMs, onSpeechEnd])
}
