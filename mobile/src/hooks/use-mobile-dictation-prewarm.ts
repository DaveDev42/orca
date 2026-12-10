import { useEffect } from 'react'
import type { OnDeviceSpeech } from '../platform/speech/on-device-speech-contract'
import { chooseMobileDictationRoute } from './mobile-dictation-device-engine'
import { registerMobileDictationPrewarm } from '../dictation/mobile-dictation-prewarm'
import { traceDictationTiming } from '../dictation/dictation-timing-trace'

// What a focused composer or a shown mic warms. With a shell that has the session extensions and a phone route, the
// recognizer itself: built for this worktree's vocabulary with its model loaded, so the press only attaches audio.
// Otherwise the recognizer status that the next start would wait on (an older shell warms on that by itself). Never
// the audio session or the microphone: an active session pins a Bluetooth car in call mode and stops the music.
export async function prewarmOnDeviceSpeech(speech: OnDeviceSpeech | null): Promise<void> {
  const route = await chooseMobileDictationRoute(speech)
  if (route.kind !== 'device' || !speech?.prewarm) {
    return
  }
  const began = Date.now()
  try {
    const warmed = await speech.prewarm()
    traceDictationTiming('prewarm', {
      state: warmed.state,
      dur: Date.now() - began,
      hints: warmed.hints
    })
  } catch {
    traceDictationTiming('prewarm', { state: 'failed', dur: Date.now() - began })
  }
}

export function useMobileDictationPrewarm(speech: OnDeviceSpeech | null, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    return registerMobileDictationPrewarm(() => {
      void prewarmOnDeviceSpeech(speech)
    })
  }, [speech, enabled])
}
