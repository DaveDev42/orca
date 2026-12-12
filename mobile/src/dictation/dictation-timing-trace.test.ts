import { afterEach, describe, expect, it } from 'vitest'
import {
  beginDictationTrace,
  readDictationTrace,
  resetDictationTraceForTests,
  setDictationTraceEnabled,
  traceDictationTiming
} from './dictation-timing-trace'

afterEach(() => resetDictationTraceForTests())

const events = () =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test reads back a JSON row it just wrote.
  readDictationTrace(0, 0).lines.map((line) => JSON.parse(line.text) as Record<string, unknown>)

describe('dictation timing trace', () => {
  it('names the dictation underway on stages that do not hold its id', () => {
    beginDictationTrace('md-1', 'computer')
    traceDictationTiming('speech-end', { by: 'quiet', quietMs: 1000 })
    traceDictationTiming('text-committed', { len: 12 })
    expect(events()).toEqual([
      { e: 'start', u: 'md-1', route: 'computer' },
      { e: 'speech-end', u: 'md-1', route: 'computer', by: 'quiet', quietMs: 1000 },
      { e: 'text-committed', u: 'md-1', route: 'computer', len: 12 }
    ])
  })

  it('never gives a prewarm between dictations the last dictation id', () => {
    beginDictationTrace('md-3', 'phone', undefined, { dur: 140 })
    traceDictationTiming('prewarm', { state: 'ready', dur: 90 })
    expect(events()).toEqual([
      { e: 'start', u: 'md-3', route: 'phone', dur: 140 },
      { e: 'prewarm', state: 'ready', dur: 90 }
    ])
  })

  it('writes nothing when switched off', () => {
    setDictationTraceEnabled(false)
    beginDictationTrace('md-2', 'phone')
    expect(readDictationTrace(0, 0).lines).toEqual([])
  })
})
