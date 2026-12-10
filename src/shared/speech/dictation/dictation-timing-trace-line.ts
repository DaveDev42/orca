// One line of the dictation timing trace (<userData>/mobile-dictation-trace.ndjson on the desktop): the phone
// page and the desktop each write lines keyed by the dictation's id, so one utterance's stages line up.
// Only ids, an event name, a route, an engine id, durations and lengths pass; transcript text, prompts and
// vocabulary never do. No zod: the phone page imports this, and zod values in its graph pull every locale table.

// The method name alone, with no schema import, for the same reason.
export const APPEND_MOBILE_DICTATION_TRACE_METHOD =
  'diagnostics.appendMobileDictationTrace' as const

export const DICTATION_TIMING_EVENTS = [
  // Phone page.
  'start',
  'speech-end',
  'recording-stop',
  'last-chunk-sent',
  'text-received',
  'text-committed',
  // Phone page, on-device route ("This phone"): the recognizer prewarmed before a press, the start resolved (with
  // whether a prewarmed recognizer served it and the phone's switches), the first words, and a final that did not
  // arrive within the bounded wait.
  'prewarm',
  'recognizer-ready',
  'first-partial',
  'final-timeout',
  // Desktop, for a dictation the phone sent it.
  'host-finish',
  'host-transcribed',
  'host-cleaned',
  // Desktop, for its own dictation (route 'computer'): the start, the mic open, the engine ready, the first live
  // words, the recording's end (by quiet or the user) and the last words landing; dur is from the start, and
  // for desktop-landed from the stop.
  'desktop-start',
  'desktop-mic-open',
  'desktop-ready',
  'desktop-first-text',
  'desktop-stop',
  'desktop-landed'
] as const

export type DictationTimingEvent = (typeof DICTATION_TIMING_EVENTS)[number]

export function isDictationTimingEvent(value: unknown): value is DictationTimingEvent {
  return DICTATION_TIMING_EVENTS.some((event) => event === value)
}

export type DictationTimingFields = {
  /** The dictation's id, the one the phone sends the desktop. */
  u?: string
  route?: 'phone' | 'computer'
  /** A model id or engine kind, never free text. */
  engine?: string
  /** What ended the recording. */
  by?: 'quiet' | 'user' | 'limit'
  /** Milliseconds a stage took. */
  dur?: number
  /** Characters of text, never the text. */
  len?: number
  /** Milliseconds of quiet the phone waited for. */
  quietMs?: number
  /** How a start met the prewarmed recognizer. */
  prewarm?: 'hit' | 'warming' | 'miss' | 'off' | 'none'
  /** A prewarm's outcome. */
  state?: 'ready' | 'needs-download' | 'unsupported' | 'failed' | 'busy' | 'off'
  /** Vocabulary hints that reached the recognizer, and the cap applied. Counts only, never the terms. */
  hints?: number
  hintCap?: number
  /** The phone's on-device switches for this dictation, 1 on and 0 off. */
  prewarmOn?: 0 | 1
  pushOn?: 0 | 1
  fastOn?: 0 | 1
  hintsOn?: 0 | 1
  /** Whether the text arrived as pushed frames (1) or by polling (0). */
  pushed?: 0 | 1
  /** The bounded wait for the recognizer's final, in milliseconds. */
  waitMs?: number
}

const ID_RE = /^[A-Za-z0-9:._-]{1,80}$/
const ROUTES = new Set(['phone', 'computer'])
const STOPS = new Set(['quiet', 'user', 'limit'])
const PREWARM_USES = new Set(['hit', 'warming', 'miss', 'off', 'none'])
const PREWARM_STATES = new Set(['ready', 'needs-download', 'unsupported', 'failed', 'busy', 'off'])
const NUMBER_FIELDS = ['dur', 'len', 'quietMs', 'hints', 'hintCap', 'waitMs'] as const
const FLAG_FIELDS = ['prewarmOn', 'pushOn', 'fastOn', 'hintsOn', 'pushed'] as const

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined
}

/**
 * The line text for one event, or null for an unknown event. Fields outside the schema, strings that are not
 * an id or a known value, and non-finite or negative numbers are dropped, so a caller cannot leak text into it.
 */
export function dictationTimingLine(event: string, fields: DictationTimingFields): string | null {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
  if (!(DICTATION_TIMING_EVENTS as readonly string[]).includes(event)) {
    return null
  }
  const line: Record<string, string | number> = { e: event }
  if (typeof fields.u === 'string' && ID_RE.test(fields.u)) {
    line.u = fields.u
  }
  if (typeof fields.route === 'string' && ROUTES.has(fields.route)) {
    line.route = fields.route
  }
  if (typeof fields.engine === 'string' && ID_RE.test(fields.engine)) {
    line.engine = fields.engine
  }
  if (typeof fields.by === 'string' && STOPS.has(fields.by)) {
    line.by = fields.by
  }
  if (typeof fields.prewarm === 'string' && PREWARM_USES.has(fields.prewarm)) {
    line.prewarm = fields.prewarm
  }
  if (typeof fields.state === 'string' && PREWARM_STATES.has(fields.state)) {
    line.state = fields.state
  }
  for (const key of NUMBER_FIELDS) {
    const value = count(fields[key])
    if (value !== undefined) {
      line[key] = value
    }
  }
  for (const key of FLAG_FIELDS) {
    const value = fields[key]
    if (value === 0 || value === 1) {
      line[key] = value
    }
  }
  return JSON.stringify(line)
}
