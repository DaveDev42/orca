import { useEffect, useRef } from 'react'
import { playDictationCue } from './dictation-cues'

/** A tone as the mic starts recording and another as it stops, when Voice settings turn them on. */
export function useDictationCues(
  recording: boolean,
  enabled: boolean,
  play: typeof playDictationCue = playDictationCue
): void {
  const wasRecordingRef = useRef(false)
  useEffect(() => {
    const was = wasRecordingRef.current
    wasRecordingRef.current = recording
    if (!enabled || was === recording) {
      return
    }
    play(recording ? 'start' : 'stop')
  }, [recording, enabled, play])
}
