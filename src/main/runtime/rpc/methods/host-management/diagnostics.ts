import { DiagnosticsMemoryParams } from '../../../../../shared/rpc-contract/host-management/diagnostics-memory-params'
import { defineMethod } from '../../core'
import { readHostLoad } from '../../../../memory/host-load'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import {
  getMobileAudioTraceLog,
  getMobileKeyboardTraceLog
} from '../../../../diagnostics/mobile-audio-trace-log'
import {
  APPEND_MOBILE_AUDIO_TRACE_METHOD,
  AppendMobileAudioTraceParamsSchema
} from '#shared/remote-runtime/diagnostics/mobile-audio-trace-contract'
import {
  APPEND_MOBILE_KEYBOARD_TRACE_METHOD,
  AppendMobileKeyboardTraceParamsSchema
} from '#shared/remote-runtime/diagnostics/mobile-keyboard-trace-contract'
import { APPEND_MOBILE_DICTATION_TRACE_METHOD } from '#shared/speech/dictation/dictation-timing-trace-line'
import { appendPhoneDictationTrace } from '../../../../diagnostics/dictation-timing-trace'
import { APPEND_MOBILE_CONNECT_TRACE_METHOD } from '#shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import { appendPhoneConnectTrace } from '../../../../diagnostics/mobile-connect-trace'

export const DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'diagnostics.hostLoad',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: null,
    handler: (): Promise<RpcResultByMethod['diagnostics.hostLoad']> => readHostLoad()
  }),
  defineMethod({
    name: 'diagnostics.memory',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: DiagnosticsMemoryParams,
    handler: async (
      params,
      { runtime, caller }
    ): Promise<RpcResultByMethod['diagnostics.memory']> => {
      const snapshot = await runtime.parts.host.getMemorySnapshot()
      if (caller?.kind === 'local-cli' || caller?.kind === 'desktop') {
        return snapshot
      }
      // Paired machines get terminals only unless they opt in with includeAgents: true.
      return toPairedMemoryReply(snapshot, { includeAgents: params.includeAgents === true })
    }
  }),
  defineMethod({
    name: APPEND_MOBILE_AUDIO_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: AppendMobileAudioTraceParamsSchema,
    // A phone's audio state trace goes to <userData>/mobile-audio-trace.ndjson, capped and rotated there.
    handler: (params) => getMobileAudioTraceLog().append(params)
  }),
  defineMethod({
    name: APPEND_MOBILE_KEYBOARD_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: AppendMobileKeyboardTraceParamsSchema,
    // A phone page's keyboard trace goes to <userData>/mobile-keyboard-trace.ndjson, capped and rotated.
    handler: (params) => getMobileKeyboardTraceLog().append(params)
  }),
  defineMethod({
    name: APPEND_MOBILE_DICTATION_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: AppendMobileAudioTraceParamsSchema,
    // A phone page's dictation timings go to <userData>/mobile-dictation-trace.ndjson, re-checked, capped and rotated.
    handler: (params) => appendPhoneDictationTrace(params)
  }),
  defineMethod({
    name: APPEND_MOBILE_CONNECT_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: AppendMobileAudioTraceParamsSchema,
    // Fork: a phone's connect-phase timings go to <userData>/mobile-connect-trace.ndjson, re-checked, capped and rotated.
    handler: (params) => appendPhoneConnectTrace(params)
  })
]
