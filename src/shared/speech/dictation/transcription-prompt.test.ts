import { describe, expect, it } from 'vitest'
import {
  buildTranscriptionPrompt,
  dictationTranscriptionPrompts,
  estimateTranscriptionPromptTokens
} from './transcription-prompt'

describe('buildTranscriptionPrompt', () => {
  it('lists the terms most important last, the way local Whisper always got them', () => {
    expect(buildTranscriptionPrompt({ terms: ['Zustand', 'Dockerfile', 'Orca'] })).toBe(
      'Orca, Dockerfile, Zustand.'
    )
  })

  it('is undefined with nothing to say, so the request carries no prompt', () => {
    expect(buildTranscriptionPrompt({})).toBeUndefined()
    expect(buildTranscriptionPrompt({ terms: ['  ', ''] })).toBeUndefined()
  })

  it('drops the least important terms to stay within the token budget', () => {
    const terms = Array.from({ length: 400 }, (_, i) => `term${i}`)
    const prompt = buildTranscriptionPrompt({ terms, tokenBudget: 60 })
    expect(prompt).toBeDefined()
    expect(estimateTranscriptionPromptTokens(prompt ?? '')).toBeLessThanOrEqual(60)
    expect(prompt?.endsWith('term1, term0.')).toBe(true)
    expect(prompt).not.toContain('term399')
  })

  it('counts Hangul as dearer than ASCII', () => {
    expect(estimateTranscriptionPromptTokens('맞아요')).toBe(6)
    expect(estimateTranscriptionPromptTokens('abcdef')).toBe(2)
  })
})

describe('dictationTranscriptionPrompts', () => {
  it('keeps the vocabulary off cloud requests unless that switch is on', () => {
    expect(dictationTranscriptionPrompts(undefined, ['Orca'])).toEqual({
      local: 'Orca.',
      cloud: undefined
    })
    expect(dictationTranscriptionPrompts({ cloudTranscriptionVocabulary: true }, ['Orca'])).toEqual(
      { local: 'Orca.', cloud: 'Orca.' }
    )
  })
})
