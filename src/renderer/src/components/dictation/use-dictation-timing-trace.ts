import { useEffect, useRef, type RefObject } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { DictationState, VoiceSettings } from '../../../../shared/speech/speech-types'
import {
  desktopAutoStopSilenceMs,
  desktopAutoStopSwitches
} from '../../../../shared/speech/dictation/dictation-auto-stop-window'
import type {
  DictationTimingEvent,
  DictationTimingFields
} from '../../../../shared/speech/dictation/dictation-timing-trace-line'
import type { DictationSession } from './dictation-session-machine'

type Span = {
  u: string
  startedAt: number
  micOpen: boolean
  ready: boolean
  firstText: boolean
  stoppedAt: number | null
  quiet: boolean
}

type Send = (event: DictationTimingEvent, fields: DictationTimingFields) => void

// Session ids restart at 1 with each launch; the launch keeps them apart in the trace.
const LAUNCH = Date.now().toString(36)

const sendToMain: Send = (event, fields) => {
  try {
    window.api.speech.traceDictationTiming(event, fields)
  } catch {
    // No preload bridge: nothing to trace.
  }
}

/**
 * The stages of this desktop's own dictation for the timing trace, so a slow start can be placed: the start, the
 * mic open, the engine ready, the first live words, the stop (by a pause or the user) and the last words landing.
 * Ids and milliseconds only, never text.
 */
export function useDictationTimingTrace(
  phase: DictationState,
  captureLive: boolean,
  sessionRef: RefObject<DictationSession>,
  voice: VoiceSettings | undefined,
  onSpeechEnd: (listener: () => void, silenceMs?: number) => () => void,
  send: Send = sendToMain
): void {
  const spanRef = useRef<Span | null>(null)
  const hasText = useAppStoreKey('liveText', (text) => text.committed + text.tentative !== '')
  const engine = voice?.sttModel
  const autoStop = desktopAutoStopSwitches(voice).autoStop
  const silenceMs = desktopAutoStopSilenceMs(voice)

  useEffect(() => {
    const now = performance.now()
    const run = sessionRef.current.run
    let span = spanRef.current
    if (phase === 'starting' && span?.u !== `desk-${LAUNCH}-${run}`) {
      span = {
        u: `desk-${LAUNCH}-${run}`,
        startedAt: now,
        micOpen: false,
        ready: false,
        firstText: false,
        stoppedAt: null,
        quiet: false
      }
      spanRef.current = span
      send('desktop-start', { u: span.u, route: 'computer', engine })
    }
    if (!span) {
      return
    }
    const dur = Math.round(now - span.startedAt)
    if (phase === 'listening' && !span.ready) {
      span.ready = true
      send('desktop-ready', { u: span.u, dur })
    }
    if (phase !== 'starting' && phase !== 'listening' && span.stoppedAt === null) {
      span.stoppedAt = now
      send('desktop-stop', { u: span.u, dur, by: span.quiet && autoStop ? 'quiet' : 'user' })
    }
    if (phase === 'idle' && span.stoppedAt !== null) {
      send('desktop-landed', { u: span.u, dur: Math.round(now - span.stoppedAt) })
      spanRef.current = null
    }
  }, [phase, sessionRef, engine, autoStop, send])

  useEffect(() => {
    const span = spanRef.current
    if (captureLive && span && !span.micOpen) {
      span.micOpen = true
      send('desktop-mic-open', { u: span.u, dur: Math.round(performance.now() - span.startedAt) })
    }
  }, [captureLive, send])

  useEffect(() => {
    const span = spanRef.current
    if (hasText && span && !span.firstText && span.stoppedAt === null) {
      span.firstText = true
      send('desktop-first-text', { u: span.u, dur: Math.round(performance.now() - span.startedAt) })
    }
  }, [hasText, send])

  // The pause detector fires once per recording; a stop right after it was the pause's.
  useEffect(
    () =>
      onSpeechEnd(() => {
        if (spanRef.current) {
          spanRef.current.quiet = true
        }
      }, silenceMs),
    [onSpeechEnd, silenceMs]
  )
}
