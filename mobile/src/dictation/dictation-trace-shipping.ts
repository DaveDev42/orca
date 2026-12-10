import * as z from 'zod'
import { APPEND_MOBILE_DICTATION_TRACE_METHOD } from '../../../src/shared/speech/dictation/dictation-timing-trace-line'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import {
  createAudioTraceFlusher,
  type AudioTraceSendResult
} from '../platform/audio-capture/audio-trace-flusher'
import {
  isDictationTraceEnabled,
  readDictationTrace,
  subscribeDictationTrace
} from './dictation-timing-trace'

const REQUEST_TIMEOUT_MS = 8_000
// Lines go out a few seconds after they are written, batched, so one dictation's stages are one call.
const FLUSH_DELAY_MS = 3_000

// A desktop from before this method refuses it; that skips quietly and the page stops sending to it.
export const mobileDictationTraceAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'diagnostics.append-mobile-dictation-trace-or-skip',
    method: APPEND_MOBILE_DICTATION_TRACE_METHOD,
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('mobile-dictation-trace-appended', z.object({}).passthrough())
  })
)

export type DictationTracePhone = { device?: string; build?: string }

/**
 * Ships the page's dictation timing trace to the desktop that serves it, the way the keyboard trace
 * goes: a cursor per host, resent lines dropped by (boot, step) on the host. Returns the stop.
 */
export function startShippingDictationTrace(
  client: UnvalidatedRpcRequestPort,
  phone: DictationTracePhone
): () => void {
  if (!isDictationTraceEnabled()) {
    return () => {}
  }
  const flusher = createAudioTraceFlusher<UnvalidatedRpcRequestPort>({
    read: (afterStep, limit) => readDictationTrace(afterStep, limit),
    send: async (sink, batch): Promise<AudioTraceSendResult> => {
      const reply = await mobileDictationTraceAppend.request(
        sink,
        {
          boot: batch.boot,
          ...(phone.device ? { device: phone.device.slice(0, 80) } : {}),
          ...(phone.build ? { build: phone.build.slice(0, 32) } : {}),
          lines: batch.lines.map((line) => ({ ms: line.ms, n: line.n, t: line.t.slice(0, 600) }))
        },
        { timeoutMs: REQUEST_TIMEOUT_MS, failWhenDisconnected: true }
      )
      return mobileDictationTraceAppend.interpret(reply).accepted ? 'ok' : 'unsupported'
    },
    setTimer: (run, ms) => setTimeout(run, ms),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the timer handle only ever comes from the setTimer above
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })
  const detach = flusher.attach('page', client)
  const unsubscribe = subscribeDictationTrace(() => flusher.request('lines', FLUSH_DELAY_MS))
  return () => {
    unsubscribe()
    detach()
  }
}
