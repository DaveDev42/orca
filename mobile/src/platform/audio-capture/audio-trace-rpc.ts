import * as z from 'zod'
import {
  APPEND_MOBILE_AUDIO_TRACE_METHOD,
  type AppendMobileAudioTraceParams
} from '../../../../src/shared/remote-runtime/diagnostics/mobile-audio-trace-contract'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { AudioTraceBatch, AudioTraceSendResult } from './audio-trace-flusher'

const REQUEST_TIMEOUT_MS = 8_000

// A desktop from before this method refuses it; that skips quietly and the phone stops sending to it.
export const mobileAudioTraceAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'diagnostics.append-mobile-audio-trace-or-skip',
    method: APPEND_MOBILE_AUDIO_TRACE_METHOD,
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('mobile-audio-trace-appended', z.object({}).passthrough())
  })
)

export type AudioTracePhone = { device?: string; build?: string }

/**
 * One batch to one host. Rejects on a transport failure so the caller retries; resolves `unsupported` when the host
 * refuses the method.
 */
export async function sendAudioTraceBatch(
  client: UnvalidatedRpcRequestPort,
  batch: AudioTraceBatch,
  phone: AudioTracePhone
): Promise<AudioTraceSendResult> {
  const params: AppendMobileAudioTraceParams = {
    boot: batch.boot,
    ...(phone.device ? { device: phone.device.slice(0, 80) } : {}),
    ...(phone.build ? { build: phone.build.slice(0, 32) } : {}),
    lines: batch.lines.map((line) => ({ ms: line.ms, n: line.n, t: line.t.slice(0, 600) }))
  }
  const reply = await mobileAudioTraceAppend.request(client, params, {
    timeoutMs: REQUEST_TIMEOUT_MS,
    failWhenDisconnected: true
  })
  return mobileAudioTraceAppend.interpret(reply).accepted ? 'ok' : 'unsupported'
}
