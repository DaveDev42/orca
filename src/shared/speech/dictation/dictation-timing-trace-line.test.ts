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

  it('refuses events outside the list', () => {
    expect(dictationTimingLine('transcript', { u: 'x' })).toBeNull()
  })
})
