import type { BridgeSpeechSessionInfo } from '../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import { traceDictationTiming } from '../dictation/dictation-timing-trace'
import { PHONE_FINAL_WAIT_MS } from './mobile-dictation-on-device-finish'

const flag = (on: boolean | undefined): 0 | 1 | undefined =>
  on === undefined ? undefined : on ? 1 : 0

/** The start resolved: how long since the press, whether a prewarmed recognizer served it, and the phone's switches. */
export function traceOnDeviceReady(
  dictationId: string,
  info: BridgeSpeechSessionInfo | null,
  pushed: boolean,
  sincePressMs: number
): void {
  traceDictationTiming('recognizer-ready', {
    u: dictationId,
    dur: sincePressMs,
    prewarm: info?.prewarm ?? 'none',
    hints: info?.hints,
    hintCap: info?.hintCap,
    engine: info?.engine ?? undefined,
    prewarmOn: flag(info?.switches.prewarm),
    pushOn: flag(info?.switches.push),
    fastOn: flag(info?.switches.fastFinish),
    hintsOn: flag(info?.switches.hints),
    pushed: pushed ? 1 : 0,
    waitMs: info?.switches.fastFinish === true ? PHONE_FINAL_WAIT_MS : undefined
  })
}
