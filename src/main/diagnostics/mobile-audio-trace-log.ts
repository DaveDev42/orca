import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type {
  AppendMobileAudioTraceParams,
  AppendMobileAudioTraceResult
} from '../../shared/remote-runtime/diagnostics/mobile-audio-trace-contract'

export const MOBILE_AUDIO_TRACE_FILENAME = 'mobile-audio-trace.ndjson'
// One file plus one rotated copy (`<name>.1`), so the trace never holds more than about twice this on disk.
export const MOBILE_AUDIO_TRACE_MAX_BYTES = 2 * 1024 * 1024
// Boots remembered for de-duplication; a phone relaunches rarely, so a handful covers any retry.
const MAX_TRACKED_BOOTS = 16

export type MobileAudioTraceLog = {
  append(params: AppendMobileAudioTraceParams): Promise<AppendMobileAudioTraceResult>
}

type MobileAudioTraceLogOptions = {
  filePath: string
  maxBytes?: number
  now?: () => number
}

/**
 * Appends a phone's audio trace as NDJSON (one object per line: `recv` host receive time, `at` the phone's own
 * time, `boot`, `dev`, `build`, `ms`, `n` step, `t` text). A resend after an ambiguous failure is dropped by
 * (boot, step), so the file never holds a line twice. State and route text only; the phone sends no audio and no
 * transcripts.
 */
export function createMobileAudioTraceLog(
  options: MobileAudioTraceLogOptions
): MobileAudioTraceLog {
  const maxBytes = options.maxBytes ?? MOBILE_AUDIO_TRACE_MAX_BYTES
  const now = options.now ?? Date.now
  const lastStepByBoot = new Map<string, number>()
  // Calls queue so a rotation never interleaves with another batch's write.
  let tail: Promise<unknown> = Promise.resolve()

  async function write(
    params: AppendMobileAudioTraceParams
  ): Promise<AppendMobileAudioTraceResult> {
    const seen = lastStepByBoot.get(params.boot) ?? 0
    const fresh = params.lines.filter((line) => line.n > seen)
    if (fresh.length === 0) {
      return { appended: 0 }
    }
    const recv = now()
    const text = `${fresh
      .map((line) =>
        JSON.stringify({
          recv,
          at: new Date(line.ms).toISOString(),
          boot: params.boot,
          dev: params.device,
          build: params.build,
          ms: line.ms,
          n: line.n,
          t: line.t
        })
      )
      .join('\n')}\n`
    await mkdir(dirname(options.filePath), { recursive: true })
    let size = 0
    try {
      size = (await stat(options.filePath)).size
    } catch {
      // No file yet.
    }
    if (size > 0 && size + Buffer.byteLength(text) > maxBytes) {
      await rename(options.filePath, `${options.filePath}.1`)
    }
    await appendFile(options.filePath, text, { mode: 0o600 })
    lastStepByBoot.delete(params.boot)
    lastStepByBoot.set(params.boot, Math.max(seen, ...fresh.map((line) => line.n)))
    while (lastStepByBoot.size > MAX_TRACKED_BOOTS) {
      const oldest = lastStepByBoot.keys().next().value
      if (oldest === undefined) {
        break
      }
      lastStepByBoot.delete(oldest)
    }
    return { appended: fresh.length }
  }

  return {
    append(params) {
      const run = tail.then(() => write(params))
      tail = run.catch(() => undefined)
      return run
    }
  }
}

let sharedLog: MobileAudioTraceLog | null = null
let sharedKeyboardLog: MobileAudioTraceLog | null = null

/** The host's one trace file under userData; created on first use. */
export function getMobileAudioTraceLog(): MobileAudioTraceLog {
  sharedLog ??= createMobileAudioTraceLog({
    filePath: join(getAppEnvironment().getPath('userData'), MOBILE_AUDIO_TRACE_FILENAME)
  })
  return sharedLog
}

// The phone page's hardware-keyboard trace: same line shape, cap and rotation, its own file.
export const MOBILE_KEYBOARD_TRACE_FILENAME = 'mobile-keyboard-trace.ndjson'

export function getMobileKeyboardTraceLog(): MobileAudioTraceLog {
  sharedKeyboardLog ??= createMobileAudioTraceLog({
    filePath: join(getAppEnvironment().getPath('userData'), MOBILE_KEYBOARD_TRACE_FILENAME)
  })
  return sharedKeyboardLog
}

// Dictation stage timings from the phone page and this desktop: same line shape, cap and rotation, its own file.
export const MOBILE_DICTATION_TRACE_FILENAME = 'mobile-dictation-trace.ndjson'

let sharedDictationLog: MobileAudioTraceLog | null = null

export function getMobileDictationTraceLog(): MobileAudioTraceLog {
  sharedDictationLog ??= createMobileAudioTraceLog({
    filePath: join(getAppEnvironment().getPath('userData'), MOBILE_DICTATION_TRACE_FILENAME)
  })
  return sharedDictationLog
}
