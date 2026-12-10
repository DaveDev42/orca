import { useCallback, useRef, useState } from 'react'
import {
  DEFAULT_DICTATION_METER,
  DICTATION_METER_WINDOW_MS,
  analyzeDictationAudioLevel,
  createDictationMeterAnalyzerState,
  dictationMeterStatesEqual,
  toPublicDictationMeterState,
  type DictationAudioLevel,
  type DictationMeterAnalyzerState,
  type DictationMeterState
} from '../../../../shared/speech/dictation/dictation-audio-meter'
import {
  AUTO_STOP_SILENCE_MS,
  createAutoStopVad,
  type AutoStopVad
} from '../../../../shared/speech/dictation/dictation-auto-stop-vad'

export type DictationMeterPublisher = (meter: DictationMeterState) => void

export function useAudioCaptureMeter(publishMeter?: DictationMeterPublisher) {
  const analyzerRef = useRef<DictationMeterAnalyzerState>(createDictationMeterAnalyzerState())
  const publishedMeterRef = useRef(DEFAULT_DICTATION_METER)
  // The phone's pause detector, fed the same 50 ms windows; it ends a tap-started dictation after a pause.
  const [vad] = useState<AutoStopVad>(createAutoStopVad)
  const [speechEndListeners] = useState(() => new Set<() => void>())

  const resetMeter = useCallback(() => {
    analyzerRef.current = createDictationMeterAnalyzerState()
    publishedMeterRef.current = DEFAULT_DICTATION_METER
    vad.reset()
    publishMeter?.(DEFAULT_DICTATION_METER)
  }, [publishMeter, vad])

  // The worklet sends one level per 50 ms window, which paces publishing.
  const measureLevel = useCallback(
    (level: DictationAudioLevel) => {
      analyzerRef.current = analyzeDictationAudioLevel(
        level,
        performance.now(),
        analyzerRef.current
      )
      if (vad.pushRms(level.rms, DICTATION_METER_WINDOW_MS)) {
        for (const listener of speechEndListeners) {
          listener()
        }
      }
      if (document.hidden) {
        return
      }
      const meter = toPublicDictationMeterState(analyzerRef.current)
      if (!dictationMeterStatesEqual(publishedMeterRef.current, meter)) {
        publishedMeterRef.current = meter
        publishMeter?.(meter)
      }
    },
    [publishMeter, vad, speechEndListeners]
  )

  // On the performance.now() clock measureLevel feeds the analyzer with.
  const getLastSpeechAt = useCallback(() => analyzerRef.current.lastSpeechAt, [])

  /** Calls the listener once per recording, when the speaker has been quiet for `silenceMs` after speaking. */
  const onSpeechEnd = useCallback(
    (listener: () => void, silenceMs = AUTO_STOP_SILENCE_MS) => {
      vad.setSilenceMs(silenceMs)
      speechEndListeners.add(listener)
      return () => {
        speechEndListeners.delete(listener)
      }
    },
    [vad, speechEndListeners]
  )

  return { resetMeter, measureLevel, getLastSpeechAt, onSpeechEnd }
}
