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

describe('buildTranscriptionPrompt with a style prompt', () => {
  it('puts the style first and the terms after it', () => {
    expect(
      buildTranscriptionPrompt({
        stylePrompt: ' 그거 맞나요? 맞아요. ',
        terms: ['Orca', 'Zustand']
      })
    ).toBe('그거 맞나요? 맞아요. Zustand, Orca.')
    expect(buildTranscriptionPrompt({ stylePrompt: '맞아요.' })).toBe('맞아요.')
  })

  it('counts the style against the budget, so a long style leaves no room for terms', () => {
    expect(
      buildTranscriptionPrompt({ stylePrompt: 'x'.repeat(300), terms: ['Orca'], tokenBudget: 100 })
    ).toBe('x'.repeat(300))
  })

  it('sends the style to both local and cloud, the vocabulary to cloud only when on', () => {
    expect(dictationTranscriptionPrompts({ transcriptionPrompt: '맞아요.' }, ['Orca'])).toEqual({
      local: '맞아요. Orca.',
      cloud: '맞아요.'
    })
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
