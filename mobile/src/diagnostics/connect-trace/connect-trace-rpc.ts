import * as z from 'zod'
import { APPEND_MOBILE_CONNECT_TRACE_METHOD } from '../../../../src/shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type {
  AudioTraceBatch,
  AudioTraceSendResult
} from '../../platform/audio-capture/audio-trace-flusher'

const REQUEST_TIMEOUT_MS = 8_000

// A desktop from before this method refuses it; that skips quietly and the phone stops sending to it.
export const mobileConnectTraceAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'diagnostics.append-mobile-connect-trace-or-skip',
    method: APPEND_MOBILE_CONNECT_TRACE_METHOD,
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('mobile-connect-trace-appended', z.object({}).passthrough())
  })
)

export type ConnectTracePhone = { device?: string; build?: string }

/** One batch of attempt records to the host they are about. */
export async function sendConnectTraceBatch(
  client: UnvalidatedRpcRequestPort,
  batch: AudioTraceBatch,
  phone: ConnectTracePhone
): Promise<AudioTraceSendResult> {
  const reply = await mobileConnectTraceAppend.request(
    client,
    {
      boot: batch.boot,
      ...(phone.device ? { device: phone.device.slice(0, 80) } : {}),
      ...(phone.build ? { build: phone.build.slice(0, 32) } : {}),
      lines: batch.lines.map((line) => ({ ms: line.ms, n: line.n, t: line.t.slice(0, 600) }))
    },
    { timeoutMs: REQUEST_TIMEOUT_MS, failWhenDisconnected: true }
  )
  return mobileConnectTraceAppend.interpret(reply).accepted ? 'ok' : 'unsupported'
}
