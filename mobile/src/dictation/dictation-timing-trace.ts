import {
  dictationTimingLine,
  type DictationTimingEvent,
  type DictationTimingFields
} from '../../../src/shared/speech/dictation/dictation-timing-trace-line'

/**
 * A ring of dictation timing lines (stage events keyed by the dictation id; never text), shipped to the
 * connected desktop like the keyboard trace so before/after latency can be read from
 * `mobile-dictation-trace.ndjson` on the host.
 */

// The fork's switch. Upstream-shaped code would ship this off; the fork turns it on to measure dictation.
export const MOBILE_DICTATION_TRACE_ENABLED = true

const RING_LINES = 2000

export type DictationTraceLine = { ms: number; step: number; text: string }
export type DictationTraceRead = {
  boot: string
  lastStep: number
  dropped: number
  lines: readonly DictationTraceLine[]
}

const boot = `dt-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`
const ring: DictationTraceLine[] = []
let step = 0
let dropped = 0
let enabled = MOBILE_DICTATION_TRACE_ENABLED
// The dictation underway, so stages that don't hold its id (the meter's speech end) still name it.
let current: { u: string; route: 'phone' | 'computer' } | null = null
const listeners = new Set<() => void>()

export function isDictationTraceEnabled(): boolean {
  return enabled
}

export function setDictationTraceEnabled(next: boolean): void {
  enabled = next
}

/** Marks the start of a dictation; later events without an id belong to it. dur: ms from the press to the open mic. */
export function beginDictationTrace(
  u: string,
  route: 'phone' | 'computer',
  engine?: string,
  fields: Pick<DictationTimingFields, 'dur'> = {}
): void {
  current = { u, route }
  traceDictationTiming('start', { ...fields, u, route, engine })
}

export function traceDictationTiming(
  event: DictationTimingEvent,
  fields: DictationTimingFields = {}
): void {
  if (!enabled) {
    return
  }
  // A prewarm happens between dictations, so it never takes the last one's id.
  const owner = event === 'prewarm' ? null : current
  const same = owner !== null && (fields.u === undefined || fields.u === owner.u)
  const text = dictationTimingLine(event, {
    ...fields,
    u: fields.u ?? owner?.u,
    route: fields.route ?? (same ? owner?.route : undefined)
  })
  if (text === null) {
    return
  }
  step += 1
  ring.push({ ms: Date.now(), step, text })
  if (ring.length > RING_LINES) {
    ring.shift()
    dropped += 1
  }
  for (const listener of listeners) {
    listener()
  }
}

/** Lines after `afterStep`, oldest first; `limit` 0 means all. */
export function readDictationTrace(afterStep: number, limit: number): DictationTraceRead {
  const after = ring.filter((line) => line.step > afterStep)
  return { boot, lastStep: step, dropped, lines: limit > 0 ? after.slice(0, limit) : after }
}

export function subscribeDictationTrace(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test seam. */
export function resetDictationTraceForTests(): void {
  ring.length = 0
  step = 0
  dropped = 0
  current = null
  enabled = MOBILE_DICTATION_TRACE_ENABLED
  listeners.clear()
}
