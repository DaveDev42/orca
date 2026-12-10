import type {
  BridgeSpeechFailure,
  BridgeSpeechRead,
  BridgeSpeechSessionInfo
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import type { OnDeviceSpeech } from '../../platform/speech/on-device-speech-contract'
import { DICTATION_CAPTURE_DRAIN_INTERVAL_MS } from '../../platform/audio-capture/dictation-capture-contract'
import { translate, type Translate } from '../../i18n/mobile-i18n'

// Which engine hears this dictation. fallback: a failed phone session may replay its audio to the computer (Automatic only).
// info: what the shell said about this start (null from a shell without the session extensions). latest: the text so
// far, cleaned, for a finish that stops waiting on the recognizer's final.
export type MobileDictationEngine =
  | { kind: 'host' }
  | {
      kind: 'device'
      fallback: boolean
      stopReading: () => void
      latest: () => string
      // Set once a stop is finishing it: reading may go on (fast finish) but no longer reports failures.
      finishing: boolean
      info: BridgeSpeechSessionInfo | null
    }

export type MobileDictationRoute =
  | { kind: 'host'; phoneBusy?: boolean }
  | { kind: 'device'; fallback: boolean; info?: BridgeSpeechSessionInfo | null; readyAt?: number }
  | { kind: 'phone-unavailable'; busy: boolean }

// Only a computer answer is remembered: it is what skips the status round trip before the microphone opens, and a
// phone that becomes ready (a download finishing) is picked up within the window.
export const MOBILE_DICTATION_HOST_ROUTE_TTL_MS = 60_000
let rememberedHost: { readonly speech: OnDeviceSpeech; readonly at: number } | null = null

/** The computer, when this recognizer answered "computer" within the window; null means ask. */
export function peekMobileDictationHostRoute(
  speech: OnDeviceSpeech | null,
  now: number = Date.now()
): { kind: 'host' } | null {
  if (speech === null) {
    return { kind: 'host' }
  }
  return rememberedHost?.speech === speech &&
    now - rememberedHost.at < MOBILE_DICTATION_HOST_ROUTE_TTL_MS
    ? { kind: 'host' }
    : null
}

// Automatic uses the phone when it is ready; This phone never sends audio to the computer; Computer is today's path.
export async function chooseMobileDictationRoute(
  speech: OnDeviceSpeech | null
): Promise<MobileDictationRoute> {
  if (speech === null) {
    return { kind: 'host' }
  }
  let status
  try {
    status = await speech.status()
  } catch {
    return { kind: 'host' }
  }
  if (status.preference === 'computer') {
    rememberedHost = { speech, at: Date.now() }
    return { kind: 'host' }
  }
  rememberedHost = null
  const fallback = status.preference === 'automatic'
  if (status.status === 'ready') {
    return { kind: 'device', fallback }
  }
  // Busy is never remembered: Automatic uses the computer this once and the next dictation asks again.
  const busy = status.status === 'busy'
  return fallback ? { kind: 'host', phoneBusy: busy } : { kind: 'phone-unavailable', busy }
}

// Arms the phone's recognizer; a failure means it refused or failed, and the caller decides between the computer and an error.
export async function startOnDeviceSpeech(
  speech: OnDeviceSpeech
): Promise<{ failure: BridgeSpeechFailure | null; info: BridgeSpeechSessionInfo | null }> {
  try {
    const started = await speech.start()
    return started.started
      ? { failure: null, info: started.info ?? null }
      : { failure: started.reason ?? 'failed', info: null }
  } catch {
    return { failure: 'failed', info: null }
  }
}

function onDeviceTranscriptSoFar(read: Pick<BridgeSpeechRead, 'committed' | 'tentative'>) {
  const committed = read.committed.trim()
  const tentative = read.tentative.trim()
  return committed && tentative ? `${committed} ${tentative}` : committed || tentative
}

// With pushed text the read is only a safety net for a lost frame or a shell that stopped pushing.
export const PUSHED_SPEECH_FALLBACK_READ_MS = 1_000

// Pushed frames when the shell pushes (speech.subscribe and the start's push switch), otherwise a poll at the audio
// drain's pace; one read in flight at a time either way. The highest revision wins across both. A failure stops
// reading and is reported once.
export function readOnDeviceSpeech(
  speech: OnDeviceSpeech,
  onText: (text: string) => void,
  onFailure: (failure: BridgeSpeechFailure) => void,
  options: { pushed?: boolean; intervalMs?: number } = {}
): () => void {
  let revision = -1
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const unsubscribe =
    options.pushed === true && speech.subscribe ? speech.subscribe((read) => take(read)) : null
  const intervalMs =
    options.intervalMs ??
    (unsubscribe !== null ? PUSHED_SPEECH_FALLBACK_READ_MS : DICTATION_CAPTURE_DRAIN_INTERVAL_MS)
  const stop = () => {
    stopped = true
    unsubscribe?.()
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
  const fail = (failure: BridgeSpeechFailure) => {
    if (!stopped) {
      stop()
      onFailure(failure)
    }
  }
  function take(read: BridgeSpeechRead): void {
    if (stopped) {
      return
    }
    if (read.failure !== null) {
      fail(read.failure)
      return
    }
    if (read.revision > revision) {
      revision = read.revision
      onText(onDeviceTranscriptSoFar(read))
    }
  }
  const tick = () => {
    void speech.read().then(
      (read) => {
        take(read)
        if (!stopped) {
          timer = setTimeout(tick, intervalMs)
        }
      },
      () => fail('failed')
    )
  }
  timer = setTimeout(tick, intervalMs)
  return stop
}

export function phoneDictationUnavailableMessage(): string {
  return translate(
    'hooks.useMobileDictation.phoneUnavailable',
    'Dictation on this phone isn’t ready. Download it in Voice settings, or choose Automatic.'
  )
}

export function phoneDictationBusyMessage(): string {
  return translate(
    'hooks.useMobileDictation.phoneBusy',
    'Dictation on this phone is still starting. Try again in a moment.'
  )
}

export function phoneDictationFailedMessage(t: Translate): string {
  return t(
    'hooks.useMobileDictation.phoneFailed',
    'Dictation on this phone stopped working. Try again.'
  )
}
