import { describe, expect, it } from 'vitest'
import { dictationTimingLine, type DictationTimingFields } from './dictation-timing-trace-line'

describe('dictationTimingLine', () => {
  it('keeps ids, the route, the engine, durations and lengths', () => {
    expect(
      JSON.parse(
        dictationTimingLine('host-transcribed', {
          u: 'md-1a2b',
          route: 'computer',
          engine: 'openai-compatible',
          dur: 141.6,
          len: 23
        }) ?? ''
      )
    ).toEqual({
      e: 'host-transcribed',
      u: 'md-1a2b',
      route: 'computer',
      engine: 'openai-compatible',
      dur: 142,
      len: 23
    })
  })

  it('never carries text: unknown fields, free-text strings and bad numbers are dropped', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    const leaky = {
      u: 'what I said out loud',
      engine: 'Orca, Zustand.',
      route: 'phone',
      by: 'quiet',
      len: -1,
      dur: Number.NaN,
      text: 'what I said out loud',
      prompt: '그거 맞나요?'
    } as DictationTimingFields
    expect(JSON.parse(dictationTimingLine('text-committed', leaky) ?? '')).toEqual({
      e: 'text-committed',
      route: 'phone',
      by: 'quiet'
    })
  })

  it('keeps the on-device stages with their enums, counts and switch flags', () => {
    expect(
      JSON.parse(
        dictationTimingLine('recognizer-ready', {
          u: 'md-9',
          dur: 212,
          prewarm: 'hit',
          engine: 'speech',
          hints: 37,
          hintCap: 100,
          prewarmOn: 1,
          pushOn: 1,
          fastOn: 0,
          hintsOn: 1,
          pushed: 1,
          waitMs: 1500
        }) ?? ''
      )
    ).toEqual({
      e: 'recognizer-ready',
      u: 'md-9',
      engine: 'speech',
      prewarm: 'hit',
      dur: 212,
      hints: 37,
      hintCap: 100,
      waitMs: 1500,
      prewarmOn: 1,
      pushOn: 1,
      fastOn: 0,
      hintsOn: 1,
      pushed: 1
    })
    expect(JSON.parse(dictationTimingLine('prewarm', { state: 'ready', dur: 80 }) ?? '')).toEqual({
      e: 'prewarm',
      state: 'ready',
      dur: 80
    })
    expect(dictationTimingLine('first-partial', { dur: 400 })).not.toBeNull()
    expect(dictationTimingLine('final-timeout', { waitMs: 1500 })).not.toBeNull()
  })

  it('drops unknown prewarm values and flags that are not 0 or 1', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    const odd = {
      prewarm: 'Zustand',
      state: 'kubernetes',
      pushOn: 2,
      fastOn: true,
      hints: -3
    } as unknown as DictationTimingFields
    expect(JSON.parse(dictationTimingLine('recognizer-ready', odd) ?? '')).toEqual({
      e: 'recognizer-ready'
    })
  })

  it('refuses events outside the list', () => {
    expect(dictationTimingLine('transcript', { u: 'x' })).toBeNull()
  })
})
