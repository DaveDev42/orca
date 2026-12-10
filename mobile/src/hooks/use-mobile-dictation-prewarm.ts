import { useEffect } from 'react'
import type { OnDeviceSpeech } from '../platform/speech/on-device-speech-contract'
import { chooseMobileDictationRoute } from './mobile-dictation-device-engine'
import { registerMobileDictationPrewarm } from '../dictation/mobile-dictation-prewarm'

// What a focused composer warms: only the recognizer status that the next start would otherwise wait on. It never
// touches the audio session or the microphone: an active session pins a Bluetooth car in call mode and stops the
// music, so audio comes up when a dictation starts.
export function useMobileDictationPrewarm(speech: OnDeviceSpeech | null, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    return registerMobileDictationPrewarm(() => {
      void chooseMobileDictationRoute(speech)
    })
  }, [speech, enabled])
}
