import { useEffect, useEffectEvent } from 'react'
import type { UseMobileDictationResult } from '../hooks/mobile-dictation-session-state'

// A tap-mode dictation ends once the speaker goes quiet; a finger holding the button is never cut off.
export function useMobileDictationQuietStop(
  dictation: Pick<UseMobileDictationResult, 'isRecording' | 'meter'>,
  dictationMode: string | undefined,
  quietStopMs: number | null,
  onQuiet: () => void
): void {
  const { meter } = dictation
  const watching = dictation.isRecording && dictationMode !== 'hold' && quietStopMs !== null
  const quiet = useEffectEvent(onQuiet)
  useEffect(() => {
    if (!watching || quietStopMs === null) {
      return
    }
    return meter.onSpeechEnd(() => quiet(), quietStopMs)
  }, [meter, watching, quietStopMs])
}
