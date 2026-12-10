import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { connectTraceLine } from '../../shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import type {
  AppendMobileAudioTraceParams,
  AppendMobileAudioTraceResult
} from '../../shared/remote-runtime/diagnostics/mobile-audio-trace-contract'
import { createMobileAudioTraceLog, type MobileAudioTraceLog } from './mobile-audio-trace-log'

// Fork: a phone's connect-phase timings, one line per attempt: same line shape, cap and rotation as the
// audio, keyboard and dictation traces, its own file.
export const MOBILE_CONNECT_TRACE_FILENAME = 'mobile-connect-trace.ndjson'

let sharedConnectLog: MobileAudioTraceLog | null = null

export function getMobileConnectTraceLog(): MobileAudioTraceLog {
  sharedConnectLog ??= createMobileAudioTraceLog({
    filePath: join(getAppEnvironment().getPath('userData'), MOBILE_CONNECT_TRACE_FILENAME)
  })
  return sharedConnectLog
}

/** Re-checks every line against the record schema, so only enums, flags and offsets are kept. */
export function sanitizeConnectTraceParams(
  params: AppendMobileAudioTraceParams
): AppendMobileAudioTraceParams | null {
  const lines = params.lines.flatMap((line) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(line.t)
    } catch {
      return []
    }
    const t = connectTraceLine(parsed)
    return t === null ? [] : [{ ...line, t }]
  })
  return lines.length > 0 ? { ...params, lines } : null
}

export async function appendPhoneConnectTrace(
  params: AppendMobileAudioTraceParams,
  log: MobileAudioTraceLog = getMobileConnectTraceLog()
): Promise<AppendMobileAudioTraceResult> {
  const kept = sanitizeConnectTraceParams(params)
  return kept ? log.append(kept) : { appended: 0 }
}
