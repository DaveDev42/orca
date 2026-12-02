import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

// A phone's native audio trace (state and route lines only, never audio or transcripts), so a dictation done
// away from a cable leaves a readable file on the host. Hosts from before the method refuse it; the phone
// treats that as "not supported" and stops sending.
export const APPEND_MOBILE_AUDIO_TRACE_METHOD = 'diagnostics.appendMobileAudioTrace' as const

export const MOBILE_AUDIO_TRACE_MAX_LINES_PER_CALL = 500
export const MOBILE_AUDIO_TRACE_MAX_LINE_CHARS = 600

export const MobileAudioTraceLineSchema = lazyZodSchema(() =>
  z
    .object({
      // Wall-clock milliseconds on the phone when the line was written.
      ms: z.number().int().nonnegative(),
      // The phone's process-wide step number (`#N` in the device log); grows within one `boot`.
      n: z.number().int().nonnegative(),
      t: z.string().max(MOBILE_AUDIO_TRACE_MAX_LINE_CHARS)
    })
    .strict()
)

export const AppendMobileAudioTraceParamsSchema = lazyZodSchema(() =>
  z
    .object({
      // One app launch; step numbers restart at 1 in a new boot.
      boot: z.string().min(1).max(40),
      device: z.string().min(1).max(80).optional(),
      build: z.string().min(1).max(32).optional(),
      lines: z.array(MobileAudioTraceLineSchema).min(1).max(MOBILE_AUDIO_TRACE_MAX_LINES_PER_CALL)
    })
    .strict()
)

export type MobileAudioTraceLine = z.infer<typeof MobileAudioTraceLineSchema>
export type AppendMobileAudioTraceParams = z.infer<typeof AppendMobileAudioTraceParamsSchema>
export type AppendMobileAudioTraceResult = { appended: number }
