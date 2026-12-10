import { DiagnosticsMemoryParams } from '../../../../../shared/rpc-contract/host-management/diagnostics-memory-params'
import { defineMethod } from '../../core'
import { readHostLoad } from '../../../../memory/host-load'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { getMobileAudioTraceLog } from '../../../../diagnostics/mobile-audio-trace-log'
import {
  APPEND_MOBILE_AUDIO_TRACE_METHOD,
  AppendMobileAudioTraceParamsSchema
} from '#shared/remote-runtime/diagnostics/mobile-audio-trace-contract'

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
  })
]
