import * as z from 'zod'
import { APPEND_MOBILE_KEYBOARD_TRACE_METHOD } from '../../../../src/shared/remote-runtime/diagnostics/mobile-keyboard-trace-contract'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import {
  createAudioTraceFlusher,
  type AudioTraceSendResult
} from '../audio-capture/audio-trace-flusher'
import {
  isKeyboardTraceEnabled,
  readKeyboardTrace,
  subscribeKeyboardTrace,
  traceKeyboard
} from './keyboard-trace'

const REQUEST_TIMEOUT_MS = 8_000
// Lines go out a few seconds after they are written, batched, so a typing burst is one call.
const FLUSH_DELAY_MS = 3_000

// A desktop from before this method refuses it; that skips quietly and the page stops sending to it.
export const mobileKeyboardTraceAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'diagnostics.append-mobile-keyboard-trace-or-skip',
    method: APPEND_MOBILE_KEYBOARD_TRACE_METHOD,
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('mobile-keyboard-trace-appended', z.object({}).passthrough())
  })
)

export type KeyboardTracePhone = { device?: string; build?: string }

/**
 * Ships the page's keyboard trace to the desktop that serves it, the way the app ships its audio
 * trace: a cursor per host, resent lines dropped by (boot, step) on the host. Returns the stop.
 */
export function startShippingKeyboardTrace(
  client: UnvalidatedRpcRequestPort,
  phone: KeyboardTracePhone
): () => void {
  if (!isKeyboardTraceEnabled()) {
    return () => {}
  }
  const flusher = createAudioTraceFlusher<UnvalidatedRpcRequestPort>({
    read: (afterStep, limit) => readKeyboardTrace(afterStep, limit),
    send: async (sink, batch): Promise<AudioTraceSendResult> => {
      const reply = await mobileKeyboardTraceAppend.request(
        sink,
        {
          boot: batch.boot,
          ...(phone.device ? { device: phone.device.slice(0, 80) } : {}),
          ...(phone.build ? { build: phone.build.slice(0, 32) } : {}),
          lines: batch.lines.map((line) => ({ ms: line.ms, n: line.n, t: line.t.slice(0, 600) }))
        },
        { timeoutMs: REQUEST_TIMEOUT_MS, failWhenDisconnected: true }
      )
      return mobileKeyboardTraceAppend.interpret(reply).accepted ? 'ok' : 'unsupported'
    },
    setTimer: (run, ms) => setTimeout(run, ms),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the timer handle only ever comes from the setTimer above
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })
  const detach = flusher.attach('page', client)
  const unsubscribe = subscribeKeyboardTrace(() => flusher.request('lines', FLUSH_DELAY_MS))
  traceKeyboard('trace-start', { device: phone.device ?? null, build: phone.build ?? null })
  return () => {
    unsubscribe()
    detach()
  }
}
