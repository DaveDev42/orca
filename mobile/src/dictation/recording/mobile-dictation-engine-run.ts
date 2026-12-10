import { translate } from '../../i18n/mobile-i18n'
import { beginDictationTrace, traceDictationTiming } from '../dictation-timing-trace'
import type { RefObject } from 'react'
import { dictationSessionErrorMessage } from '../mobile-dictation-setup'
import type { DictationCapture } from '../../platform/audio-capture/dictation-capture-contract'
import type { OnDeviceSpeech } from '../../platform/speech/on-device-speech-contract'
import { openMobileDictationCapture } from './mobile-dictation-capture-open'
import { createMobileDictationId, type DictationStatus } from './mobile-dictation-session-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type {
  MobileDictationAudioPhase,
  MobileDictationTranscriptSoFar
} from './mobile-dictation-audio-chunk'
import { cancelDesktopDictation } from './mobile-dictation-desktop-start'
import { traceOnDeviceReady } from './mobile-dictation-on-device-trace'
import {
  chooseMobileDictationRoute,
  peekMobileDictationHostRoute,
  phoneDictationBusyMessage,
  phoneDictationFailedMessage,
  phoneDictationUnavailableMessage,
  readOnDeviceSpeech,
  startOnDeviceSpeech,
  type MobileDictationEngine,
  type MobileDictationRoute
} from './mobile-dictation-device-engine'
import type { MobileDictationPendingAudioBudget } from './mobile-dictation-pending-audio-budget'
import type { MobileDictationHeldAudio } from './mobile-dictation-held-audio'
import type { MobileDictationRecording } from './mobile-dictation-recording'
import {
  replayMobileDictationToHost,
  startMobileDictationOnHost
} from './mobile-dictation-host-start'
import type { ShowMobileDictationEngine } from './mobile-dictation-engine-shown'

// What the engines share with useMobileDictation: its refs (read at call time) and its state transitions.
export type MobileDictationRun = {
  readonly status: RefObject<DictationStatus>
  readonly activeId: RefObject<string | null>
  readonly client: RefObject<RpcClient | null>
  readonly speech: RefObject<OnDeviceSpeech | null>
  readonly engine: RefObject<MobileDictationEngine>
  readonly enabled: RefObject<boolean>
  readonly generation: RefObject<number>
  readonly stopWhenStarted: RefObject<boolean>
  readonly audioPhase: RefObject<MobileDictationAudioPhase>
  readonly pendingChunks: RefObject<Set<Promise<void>>>
  readonly pendingAudioBudget: RefObject<MobileDictationPendingAudioBudget>
  readonly heldAudio: RefObject<MobileDictationHeldAudio>
  readonly recording: RefObject<MobileDictationRecording>
  readonly sendHeldAudio: RefObject<() => void>
  readonly finish: RefObject<(emptyTranscriptMessage: string) => Promise<void>>
  readonly onTranscript: RefObject<(text: string) => void>
  readonly onAudioLimitReached: RefObject<(() => void) | undefined>
  readonly worktreeId: RefObject<string | undefined>
  readonly keptTranscript: MobileDictationTranscriptSoFar
  // Date.now() when this recording last measured as speech; 0 until then.
  readonly lastSpeechAt: () => number
  // keepText: leave the words so far on screen (recording, finishing, or a failure kept for Retry).
  readonly applyStatus: (next: DictationStatus, keepText?: boolean) => void
  readonly showEngine: ShowMobileDictationEngine
  readonly closeDictationAudio: () => void
  // kept: the recording stays for Retry, the words so far stay shown, and nothing is inserted yet.
  readonly reportError: (err: unknown, kept?: boolean) => void
  readonly failActiveDictation: (dictationId: string, err: unknown) => void
}

// Stop whichever engine heard this dictation; only a computer session needs a cancel on the wire.
export function releaseMobileDictationEngine(
  run: Pick<MobileDictationRun, 'engine' | 'speech'>,
  client: RpcClient | null,
  dictationId: string | null
): Promise<void> {
  const engine = run.engine.current
  run.engine.current = { kind: 'host' }
  if (engine.kind === 'device') {
    engine.stopReading()
    run.speech.current?.cancel()
    return Promise.resolve()
  }
  return client && dictationId ? cancelDesktopDictation(client, dictationId) : Promise.resolve()
}

// Close the dictation with its final text; both engines end here.
export function settleMobileDictation(
  run: MobileDictationRun,
  text: string,
  emptyTranscriptMessage: string
): void {
  run.activeId.current = null
  run.engine.current = { kind: 'host' }
  run.audioPhase.current = 'closed'
  run.heldAudio.current.clear()
  run.recording.current.clear()
  run.pendingChunks.current.clear()
  run.pendingAudioBudget.current.reset()
  run.applyStatus('idle')
  if (text) {
    run.onTranscript.current(text)
  } else {
    run.reportError(new Error(emptyTranscriptMessage))
  }
}

// The computer that can hear the whole recording again: Automatic only, and never while offline.
export function replayClient(
  run: MobileDictationRun,
  engine: Extract<MobileDictationEngine, { kind: 'device' }>
): RpcClient | null {
  const client = run.client.current
  return engine.fallback && client?.getState() === 'connected' && run.recording.current.complete
    ? client
    : null
}

// The phone's recognizer failed or heard nothing: replay the recording to the computer, as a start's held audio (seq from 0), and carry on there.
export async function fallBackMobileDictationToHost(
  run: MobileDictationRun,
  dictationId: string,
  finishing: boolean,
  onStartFailed?: () => void
): Promise<void> {
  const engine = run.engine.current
  if (engine.kind !== 'device' || run.activeId.current !== dictationId) {
    return
  }
  engine.stopReading()
  run.speech.current?.cancel()
  const client = replayClient(run, engine)
  // Offline there is no computer to replay to; fail now with the phone's text rather than wait out the reconnect grace.
  if (!client) {
    run.failActiveDictation(dictationId, new Error(phoneDictationFailedMessage(translate)))
    return
  }
  // A start allowed to fail quietly shows the computer only once it accepts.
  if (!onStartFailed) {
    run.showEngine('computer')
  }
  // A stop that began while the phone was still live is already processing; the computer must finish it too.
  run.stopWhenStarted.current = finishing || run.status.current === 'processing'
  await replayMobileDictationToHost(run, client, dictationId, run.generation.current, onStartFailed)
}

// Pick the engine before the mic opens, and arm the phone's recognizer so it hears the first word.
// Null: stale, or the phone failed with no fallback allowed (thrown). Device: armed. Host: use the computer.
async function armMobileDictationEngine(
  run: MobileDictationRun,
  isCurrent: () => boolean,
  setupIfHost: boolean
): Promise<Exclude<MobileDictationRoute, { kind: 'phone-unavailable' }> | null> {
  const speech = run.speech.current
  const route = await chooseMobileDictationRoute(speech)
  if (!isCurrent()) {
    return null
  }
  if (route.kind === 'phone-unavailable') {
    throw new Error(route.busy ? phoneDictationBusyMessage() : phoneDictationUnavailableMessage())
  }
  if (route.kind === 'host' && setupIfHost) {
    throw new Error('voice_model_not_selected')
  }
  if (route.kind === 'host' || speech === null) {
    return { kind: 'host' }
  }
  const { failure: refused, info } = await startOnDeviceSpeech(speech)
  if (!isCurrent()) {
    if (refused === null) {
      speech.cancel()
    }
    return null
  }
  if (refused === null) {
    return { ...route, info, readyAt: Date.now() }
  }
  if (!route.fallback) {
    throw new Error(
      refused === 'busy' ? phoneDictationBusyMessage() : phoneDictationFailedMessage(translate)
    )
  }
  if (setupIfHost) {
    throw new Error('voice_model_not_selected')
  }
  return { kind: 'host' }
}

// Recording started on the phone: no computer round trip, text pushed or read on the drain tick, audio held for a replay.
function commitMobileDictationOnDevice(
  run: MobileDictationRun,
  dictationId: string,
  route: Extract<MobileDictationRoute, { kind: 'device' }>,
  pressedAt: number
): void {
  const speech = run.speech.current
  if (speech === null) {
    return
  }
  const info = route.info ?? null
  const pushed = info?.switches.push === true && speech.subscribe !== undefined
  traceOnDeviceReady(dictationId, info, pushed, (route.readyAt ?? pressedAt) - pressedAt)
  let latest = ''
  const engine: Extract<MobileDictationEngine, { kind: 'device' }> = {
    kind: 'device',
    fallback: route.fallback,
    info,
    finishing: false,
    latest: () => latest,
    stopReading: readOnDeviceSpeech(
      speech,
      (text) => {
        if (run.activeId.current === dictationId) {
          if (latest === '' && text !== '') {
            traceDictationTiming('first-partial', {
              u: dictationId,
              dur: Date.now() - pressedAt,
              pushed: pushed ? 1 : 0
            })
          }
          latest = text
          // Lowest rank: once a fallback replays the audio, the computer's numbered text replaces the phone's.
          run.keptTranscript.note(dictationId, text, Number.NEGATIVE_INFINITY)
        }
      },
      // While a fast finish still reads, its own outcome decides; a session the finish ended is not a failure.
      () => {
        if (!engine.finishing) {
          void fallBackMobileDictationToHost(run, dictationId, false)
        }
      },
      { pushed }
    )
  }
  run.engine.current = engine
  // The recording keeps the phone's audio for a replay; nothing goes to the computer while the phone hears it.
  run.audioPhase.current = 'closed'
  run.heldAudio.current.clear()
  run.applyStatus('recording')
  run.showEngine('phone')
  if (run.stopWhenStarted.current) {
    void run.finish.current(dictationSessionErrorMessage('no-speech'))
  }
}

const HOST_ENGINE = { kind: 'host' } as const

// Pick the engine, open the mic from the tap, then start the phone's recognizer or the computer's session.
export async function startMobileDictation(
  run: MobileDictationRun,
  capture: DictationCapture,
  setupIfHost: boolean
): Promise<void> {
  const client = run.client.current
  const pressedAt = Date.now()
  const generation = run.generation.current + 1
  run.generation.current = generation
  run.stopWhenStarted.current = false
  run.applyStatus('starting')
  const isCurrentGeneration = () => run.generation.current === generation
  // Without a phone recognizer, or when it recently answered "computer", the mic opens at once; the status is
  // refreshed behind the tap. Otherwise, or when the computer still needs setup, wait for the recognizer status first.
  const remembered = peekMobileDictationHostRoute(run.speech.current)
  if (remembered !== null && run.speech.current !== null) {
    void chooseMobileDictationRoute(run.speech.current)
  }
  const engine =
    remembered !== null && !setupIfHost
      ? HOST_ENGINE
      : await armMobileDictationEngine(run, isCurrentGeneration, setupIfHost).catch(
          (err: unknown) => {
            run.applyStatus('idle')
            throw err
          }
        )
  if (engine === null || (engine.kind === 'host' && !client)) {
    if (engine !== null) {
      run.applyStatus('idle')
    }
    return
  }
  // A phone recognizer armed for a mic that never opened must not keep listening.
  const disarm = () => {
    if (engine.kind === 'device') {
      run.speech.current?.cancel()
    }
  }
  const recording = await openMobileDictationCapture({
    capture,
    isCurrent: () => isCurrentGeneration() && run.enabled.current,
    isCurrentGeneration,
    setIdle: () => run.applyStatus('idle'),
    // Record from the tap: speech during the host's engine build and round trip is held, not lost; a phone dictation holds it all for a replay.
    hold: () => {
      run.audioPhase.current = 'holding'
    },
    close: run.closeDictationAudio
  }).catch((err: unknown) => {
    disarm()
    throw err
  })
  if (!recording) {
    disarm()
    return
  }
  const dictationId = createMobileDictationId()
  run.activeId.current = dictationId
  beginDictationTrace(dictationId, engine.kind === 'device' ? 'phone' : 'computer', undefined, {
    dur: Date.now() - pressedAt
  })
  if (engine.kind === 'device') {
    commitMobileDictationOnDevice(run, dictationId, engine, pressedAt)
  } else if (client) {
    await startMobileDictationOnHost(run, client, dictationId, generation)
  }
}
