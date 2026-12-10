import { DiagnosticsMemoryParams } from '../../../../../shared/rpc-contract/host-management/diagnostics-memory-params'
import { defineMethod } from '../../core'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import { getMobileAudioTraceLog } from '../../../../diagnostics/mobile-audio-trace-log'
import {
  APPEND_MOBILE_AUDIO_TRACE_METHOD,
  AppendMobileAudioTraceParamsSchema
} from '../../../../../shared/remote-runtime/diagnostics/mobile-audio-trace-contract'

export const DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'diagnostics.memory',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: DiagnosticsMemoryParams,
    handler: async (params, { runtime, caller }) => {
      const snapshot = await runtime.getMemorySnapshot()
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
  })
]
