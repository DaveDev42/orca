import { traceDictationTiming } from '../dictation-timing-trace'
import type { MobileDictationEngine } from './mobile-dictation-device-engine'
import {
  fallBackMobileDictationToHost,
  replayClient,
  settleMobileDictation,
  type MobileDictationRun
} from './mobile-dictation-engine-run'
import { finishWithin, PHONE_FINAL_WAIT_MS } from './mobile-dictation-on-device-finish'

// The phone's final text, or a replay to the computer when the phone could not give one. With fast finish the wait for
// the final is bounded: past it, the text so far is committed (and the late final dropped), unless there is none.
export async function finishMobileDictationOnDevice(
  run: MobileDictationRun,
  engine: Extract<MobileDictationEngine, { kind: 'device' }>,
  dictationId: string,
  emptyTranscriptMessage: string,
  isCurrent: () => boolean
): Promise<void> {
  const speech = run.speech.current
  const stoppedAt = Date.now()
  const waitMs = engine.info?.switches.fastFinish === true ? PHONE_FINAL_WAIT_MS : null
  // Fast finish keeps reading through the final pass, so the words on screen and the fallback text stay current.
  engine.finishing = true
  if (waitMs === null) {
    engine.stopReading()
  }
  const finishing = speech === null ? Promise.resolve(null) : speech.finish().catch(() => null)
  const bounded = await finishWithin(finishing, waitMs, engine.latest)
  engine.stopReading()
  if (!isCurrent()) {
    return
  }
  if (bounded.kind === 'timeout') {
    traceDictationTiming('final-timeout', {
      u: dictationId,
      dur: Date.now() - stoppedAt,
      waitMs: waitMs ?? undefined,
      len: bounded.text.length
    })
    speech?.cancel()
    settleMobileDictation(run, bounded.text, emptyTranscriptMessage)
    return
  }
  const finished = bounded.finished
  if (finished === null || finished.failure !== null || finished.text === null) {
    await fallBackMobileDictationToHost(run, dictationId, true)
    return
  }
  const text = finished.text.trim()
  const settle = () => {
    traceDictationTiming('text-received', {
      u: dictationId,
      len: text.length,
      dur: Date.now() - stoppedAt
    })
    settleMobileDictation(run, text, emptyTranscriptMessage)
  }
  // A recognizer set to another language hears speech as nothing; if the computer can't start, the phone's answer stands.
  const heardSpeech = run.lastSpeechAt() > 0 && run.recording.current.bytes > 0
  if (finished.heardNothing && heardSpeech && replayClient(run, engine)) {
    await fallBackMobileDictationToHost(run, dictationId, true, settle)
    return
  }
  settle()
}
