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
  // Desktop, for a dictation the phone sent it.
  'host-finish',
  'host-transcribed',
  'host-cleaned'
] as const

export type DictationTimingEvent = (typeof DICTATION_TIMING_EVENTS)[number]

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
}

const ID_RE = /^[A-Za-z0-9:._-]{1,80}$/
const ROUTES = new Set(['phone', 'computer'])
const STOPS = new Set(['quiet', 'user', 'limit'])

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
  for (const key of ['dur', 'len', 'quietMs'] as const) {
    const value = count(fields[key])
    if (value !== undefined) {
      line[key] = value
    }
  }
  return JSON.stringify(line)
}
