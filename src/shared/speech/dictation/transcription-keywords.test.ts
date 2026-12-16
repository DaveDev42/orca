import { describe, expect, it } from 'vitest'
import { selectTranscriptionTerms } from './transcription-keywords'

describe('selectTranscriptionTerms', () => {
  it('keeps distinct trimmed terms in order and drops blanks and characters a provider rejects', () => {
    expect(selectTranscriptionTerms([' Alpha ', '', 'Beta', 'Alpha', 'a<b', 'c\nd'])).toEqual([
      'Alpha',
      'Beta'
    ])
  })

  it('cuts from the least important end to fit the budget', () => {
    const terms = Array.from({ length: 200 }, (_, i) => `term-${i}`)
    const kept = selectTranscriptionTerms(terms)
    expect(kept.length).toBeLessThan(terms.length)
    expect(kept).toEqual(terms.slice(0, kept.length))
  })
})
