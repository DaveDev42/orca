import type { BridgeSpeechFinish } from '../../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'

/**
 * Fast finish: how long a stop waits for the phone recognizer's final before it commits the text so far. Traced with
 * each dictation (recognizer-ready waitMs, final-timeout). The final normally lands well inside it: the recognizer has
 * heard every word by the time the quiet window (1.0-1.6 s) ends the dictation.
 */
export const PHONE_FINAL_WAIT_MS = 1_500

export type BoundedFinish<Finish extends BridgeSpeechFinish = BridgeSpeechFinish> =
  | { kind: 'final'; finished: Finish | null }
  | { kind: 'timeout'; text: string }

/**
 * The recognizer's final, or past waitMs the latest text so far. With no text so far there is nothing to show, so it
 * keeps waiting for the final (as with no bound). waitMs null waits for the final however long it takes.
 */
export async function finishWithin<Finish extends BridgeSpeechFinish>(
  finishing: Promise<Finish | null>,
  waitMs: number | null,
  latest: () => string
): Promise<BoundedFinish<Finish>> {
  if (waitMs === null) {
    return { kind: 'final', finished: await finishing }
  }
  let timer: ReturnType<typeof setTimeout> | null = null
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => resolve('expired'), waitMs)
  })
  try {
    const first = await Promise.race([finishing, expired])
    if (first !== 'expired') {
      return { kind: 'final', finished: first }
    }
  } finally {
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
  const text = latest().trim()
  return text === '' ? { kind: 'final', finished: await finishing } : { kind: 'timeout', text }
}
