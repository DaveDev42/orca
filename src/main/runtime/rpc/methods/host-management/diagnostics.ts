import { defineMethod } from '../../core'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import {
  getMobileAudioTraceLog,
  getMobileKeyboardTraceLog
} from '../../../../diagnostics/mobile-audio-trace-log'
import {
  APPEND_MOBILE_AUDIO_TRACE_METHOD,
  AppendMobileAudioTraceParamsSchema
} from '../../../../../shared/remote-runtime/diagnostics/mobile-audio-trace-contract'
import {
  APPEND_MOBILE_KEYBOARD_TRACE_METHOD,
  AppendMobileKeyboardTraceParamsSchema
} from '../../../../../shared/remote-runtime/diagnostics/mobile-keyboard-trace-contract'

export const DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'diagnostics.memory',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, caller }) => {
      // Paired machines get terminals only, as before; chat detail stays on this machine for now.
      const snapshot = await runtime.getMemorySnapshot()
      return caller?.kind === 'local-cli' || caller?.kind === 'desktop'
        ? snapshot
        : toPairedMemoryReply(snapshot)
    }
  }),
  defineMethod({
    name: APPEND_MOBILE_AUDIO_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: AppendMobileAudioTraceParamsSchema,
    // A phone's audio state trace goes to <userData>/mobile-audio-trace.ndjson, capped and rotated there.
    handler: (params) => getMobileAudioTraceLog().append(params)
  }),
  defineMethod({
    name: APPEND_MOBILE_KEYBOARD_TRACE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: AppendMobileKeyboardTraceParamsSchema,
    // A phone page's keyboard trace goes to <userData>/mobile-keyboard-trace.ndjson, capped and rotated.
    handler: (params) => getMobileKeyboardTraceLog().append(params)
  })
]
