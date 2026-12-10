import {
  dictationTimingLine,
  isDictationTimingEvent,
  type DictationTimingEvent,
  type DictationTimingFields
} from '../../shared/speech/dictation/dictation-timing-trace-line'
import type {
  AppendMobileAudioTraceParams,
  AppendMobileAudioTraceResult
} from '../../shared/remote-runtime/diagnostics/mobile-audio-trace-contract'
import { getMobileDictationTraceLog, type MobileAudioTraceLog } from './mobile-audio-trace-log'

// The fork's switch for the desktop's own lines; the phone page has its own (MOBILE_DICTATION_TRACE_ENABLED).
export const HOST_DICTATION_TRACE_ENABLED = true

const HOST_BOOT = `host-${Date.now().toString(36)}`
let hostStep = 0

/** Re-checks every line a phone sends against the timing schema, so only ids, durations and lengths are kept. */
export function sanitizeDictationTraceParams(
  params: AppendMobileAudioTraceParams
): AppendMobileAudioTraceParams | null {
  const lines = params.lines.flatMap((line) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(line.t)
    } catch {
      return []
    }
    if (typeof parsed !== 'object' || parsed === null || !('e' in parsed)) {
      return []
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
    const { e, ...fields } = parsed as { e: unknown } & DictationTimingFields
    const t = typeof e === 'string' ? dictationTimingLine(e, fields) : null
    return t === null ? [] : [{ ...line, t }]
  })
  return lines.length > 0 ? { ...params, lines } : null
}

export async function appendPhoneDictationTrace(
  params: AppendMobileAudioTraceParams,
  log: MobileAudioTraceLog = getMobileDictationTraceLog()
): Promise<AppendMobileAudioTraceResult> {
  const kept = sanitizeDictationTraceParams(params)
  return kept ? log.append(kept) : { appended: 0 }
}

/** One desktop-side stage of a dictation a phone sent here; never throws into the dictation. */
export function traceHostDictationTiming(
  event: DictationTimingEvent,
  fields: DictationTimingFields
): void {
  if (!HOST_DICTATION_TRACE_ENABLED) {
    return
  }
  const t = dictationTimingLine(event, fields)
  if (t === null) {
    return
  }
  hostStep += 1
  void getMobileDictationTraceLog()
    .append({ boot: HOST_BOOT, device: 'desktop', lines: [{ ms: Date.now(), n: hostStep, t }] })
    .catch(() => undefined)
}

/** A stage of this desktop's own dictation, sent by its renderer; anything not in the schema is dropped. */
export function traceDesktopDictationTiming(event: unknown, fields: unknown): void {
  if (isDictationTimingEvent(event) && typeof fields === 'object' && fields !== null) {
    traceHostDictationTiming(event, fields)
  }
}
