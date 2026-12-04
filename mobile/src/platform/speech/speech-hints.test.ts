import { describe, expect, it } from 'vitest'
import { capSpeechHints, SPEECH_HINT_CAP } from './speech-hints'

describe('capSpeechHints', () => {
  it('keeps distinct trimmed terms in order and skips empty and long ones', () => {
    expect(
      capSpeechHints([' Zustand ', 'Dockerfile', 'Zustand', '', 'x'.repeat(65), 'GUIDE.md'])
    ).toEqual(['Zustand', 'Dockerfile', 'GUIDE.md'])
  })

  it('stops at the cap, counting only kept terms', () => {
    const terms = Array.from({ length: 250 }, (_, index) => `term-${index % 180}`)
    const hints = capSpeechHints(terms)
    expect(SPEECH_HINT_CAP).toBe(100)
    expect(hints).toHaveLength(100)
    expect(hints[99]).toBe('term-99')
    expect(capSpeechHints(terms, 3)).toEqual(['term-0', 'term-1', 'term-2'])
  })
})
