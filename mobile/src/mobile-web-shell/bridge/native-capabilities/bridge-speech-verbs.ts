import * as z from 'zod'
import { SPEECH_HINT_CAP, SPEECH_HINT_MAX_CHARS } from '../../../platform/speech/speech-hints'

// On-device recognition runs in the shell, which feeds it the microphone it already owns; the page keeps the PCM it drains so a failure can replay it to the computer.
// One verb with an action keeps the session route within the grant ceiling. The page polls read on its audio drain tick; with the session grant the shell also pushes each change as a frame.
export const BRIDGE_SPEECH_VERB = 'native.speech.act'

// busy: the phone's speech service didn't answer this time; use the computer (or say so) and ask again next dictation.
export const BRIDGE_SPEECH_STATUSES = ['ready', 'needs-download', 'busy', 'unsupported'] as const

export type BridgeSpeechStatus = (typeof BRIDGE_SPEECH_STATUSES)[number]

// Every code sends the page to the computer; keep them coarse so a newer engine cannot invent one a shipped page rejects.
export const BRIDGE_SPEECH_FAILURES = [
  'unsupported',
  'needs-download',
  'permission-denied',
  'busy',
  'failed'
] as const

export type BridgeSpeechFailure = (typeof BRIDGE_SPEECH_FAILURES)[number]

// The phone's own choice, kept by the shell: Automatic uses the phone when it can, This phone never sends audio to the computer, Computer is today's path.
export const DICTATION_ENGINE_PREFERENCES = ['automatic', 'phone', 'computer'] as const

export type DictationEnginePreference = (typeof DICTATION_ENGINE_PREFERENCES)[number]

const localeSchema = z.string().min(1).max(35)

/**
 * Optional, declared by a page that knows the session extensions: a prewarm action, vocabulary hints on start, the
 * start's info, and recognizer text pushed as frames instead of only answered to read. An older page declares none,
 * so the shell answers it exactly as before; an older shell never grants it, so a newer page polls read and sends
 * no hints.
 */
export const BRIDGE_SPEECH_SESSION_GRANT = 'speechSession'

/** Shell to page, only on that grant: the live session's text (or its failure), the same shape read answers. */
export const BRIDGE_SPEECH_TEXT_FRAME = 'speechText'

/** At most this many hints reach a recognizer; see speech-hints.ts. */
export const BRIDGE_SPEECH_HINT_CAP = SPEECH_HINT_CAP
export const BRIDGE_SPEECH_HINT_MAX_CHARS = SPEECH_HINT_MAX_CHARS

const hintsSchema = z
  .array(z.string().min(1).max(BRIDGE_SPEECH_HINT_MAX_CHARS))
  .max(BRIDGE_SPEECH_HINT_CAP)

const statusParamsSchema = z.strictObject({ action: z.literal('status'), locale: localeSchema })
// Arm before native.audio.start so the recognizer hears the first word; the shell feeds it every captured sample from then on.
// hints only from a page holding the session grant; an older shell's strict schema refuses the key.
const startParamsSchema = z.strictObject({
  action: z.literal('start'),
  locale: localeSchema,
  hints: hintsSchema.optional()
})
// Build and load the recognizer for this locale and vocabulary before a press. Never the audio session or the mic.
const prewarmParamsSchema = z.strictObject({
  action: z.literal('prewarm'),
  locale: localeSchema,
  hints: hintsSchema
})
const readParamsSchema = z.strictObject({ action: z.literal('read') })
const finishParamsSchema = z.strictObject({ action: z.literal('finish') })
const cancelParamsSchema = z.strictObject({ action: z.literal('cancel') })

export const speechParamsSchema = z.discriminatedUnion('action', [
  statusParamsSchema,
  startParamsSchema,
  prewarmParamsSchema,
  readParamsSchema,
  finishParamsSchema,
  cancelParamsSchema
])

const textSchema = z.string().max(64_000)

// Assets are downloaded from the phone's Voice settings, which talk to the recognizer directly.
export const speechStatusResultSchema = z.strictObject({
  status: z.enum(BRIDGE_SPEECH_STATUSES),
  locale: localeSchema.nullable(),
  preference: z.enum(DICTATION_ENGINE_PREFERENCES)
})

// How the start met a prewarmed recognizer; none: the binary can't prewarm.
export const BRIDGE_SPEECH_PREWARM_USES = ['hit', 'warming', 'miss', 'off', 'none'] as const
export type BridgeSpeechPrewarmUse = (typeof BRIDGE_SPEECH_PREWARM_USES)[number]

// The phone's on-device switches and what this start did, for the page's trace and its finish. Numbers and enums only.
// Not strict: a newer shell may add fields an older page then drops.
export const speechSessionInfoSchema = z.object({
  prewarm: z.enum(BRIDGE_SPEECH_PREWARM_USES),
  hints: z.number().int().nonnegative(),
  hintCap: z.number().int().nonnegative(),
  hintsSupported: z.boolean().nullable(),
  engine: z
    .string()
    .regex(/^[a-z0-9-]{1,24}$/)
    .nullable(),
  switches: z.object({
    prewarm: z.boolean(),
    push: z.boolean(),
    fastFinish: z.boolean(),
    hints: z.boolean()
  })
})

export type BridgeSpeechSessionInfo = z.infer<typeof speechSessionInfoSchema>

// info only for a page holding the session grant; an older page's strict schema refuses the key.
export const speechStartResultSchema = z.strictObject({
  started: z.boolean(),
  locale: localeSchema.nullable(),
  reason: z.enum(BRIDGE_SPEECH_FAILURES).nullable(),
  info: speechSessionInfoSchema.optional()
})

// off: the phone's prewarm switch is off or it dictates on the computer; busy: the speech service didn't answer.
export const BRIDGE_SPEECH_PREWARM_STATES = [
  'ready',
  'needs-download',
  'unsupported',
  'failed',
  'busy',
  'off'
] as const
export type BridgeSpeechPrewarmState = (typeof BRIDGE_SPEECH_PREWARM_STATES)[number]

export const speechPrewarmResultSchema = z.strictObject({
  state: z.enum(BRIDGE_SPEECH_PREWARM_STATES),
  ms: z.number().int().nonnegative(),
  hints: z.number().int().nonnegative()
})

// Same {revision, committed, tentative} shape the computer's chunk replies grow, so one transcript-so-far owner reads both.
// failure is set once the live session died; the page then replays its kept audio to the computer.
export const speechReadResultSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  committed: textSchema,
  tentative: textSchema,
  failure: z.enum(BRIDGE_SPEECH_FAILURES).nullable()
})

export const speechFinishResultSchema = z.strictObject({
  text: textSchema.nullable(),
  failure: z.enum(BRIDGE_SPEECH_FAILURES).nullable()
})

export const speechCancelResultSchema = z.strictObject({})

export type BridgeSpeechStatusResult = z.infer<typeof speechStatusResultSchema>
export type BridgeSpeechStartResult = z.infer<typeof speechStartResultSchema>
export type BridgeSpeechRead = z.infer<typeof speechReadResultSchema>
export type BridgeSpeechFinish = z.infer<typeof speechFinishResultSchema>
export type BridgeSpeechPrewarm = z.infer<typeof speechPrewarmResultSchema>

// The verb table validates the shell's reply against any action's shape; the page re-parses with the action's own.
export const speechResultSchema = z.union([
  speechStatusResultSchema,
  speechStartResultSchema,
  speechPrewarmResultSchema,
  speechReadResultSchema,
  speechFinishResultSchema,
  speechCancelResultSchema
])
