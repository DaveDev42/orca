import { describe, expect, it } from 'vitest'
import { normalizeDictationTerms } from './dictation-dictionary'
import {
  formatDictationVocabularyFile,
  mergeDictationVocabulary,
  parseDictationVocabularyFile
} from './dictation-vocabulary-file'

describe('parseDictationVocabularyFile', () => {
  it('reads heard-as<TAB>term lines, comma lines and bare terms, and skips what is not a term', () => {
    const file = [
      '﻿# generated',
      '도커\tdocker',
      '가이드 엠디\tGUIDE.md\r',
      '',
      '오르카,Orca',
      'Zustand',
      '지울것\t',
      'a\tb\tc',
      `${'x'.repeat(101)}\tlong`
    ].join('\n')
    expect(parseDictationVocabularyFile(file)).toEqual({
      entries: [
        { heardAs: '도커', term: 'docker' },
        { heardAs: '가이드 엠디', term: 'GUIDE.md' },
        { heardAs: '오르카', term: 'Orca' },
        { term: 'Zustand' }
      ],
      skipped: 3
    })
  })

  it('reads back what it writes, a bare term with a comma included', () => {
    const terms = [
      { term: 'docker', heardAs: '도커' },
      { term: 'Hello, World' },
      { term: 'Zustand' }
    ]
    expect(parseDictationVocabularyFile(formatDictationVocabularyFile(terms)).entries).toEqual(
      terms
    )
  })
})

describe('mergeDictationVocabulary', () => {
  it('appends new entries, counts duplicates and stops at the cap', () => {
    const current = [{ term: 'Orca', heardAs: '오르카' }]
    const merged = mergeDictationVocabulary(current, [
      { term: 'Orca', heardAs: '오르카' },
      { term: 'Orca' },
      { term: 'Orca' }
    ])
    expect(merged).toMatchObject({ added: 1, duplicates: 2, overCap: 0 })
    expect(merged.terms).toEqual([{ term: 'Orca', heardAs: '오르카' }, { term: 'Orca' }])

    const full = Array.from({ length: 2000 }, (_, i) => ({ term: `t${i}` }))
    expect(mergeDictationVocabulary(full, [{ term: 'one more' }])).toMatchObject({
      added: 0,
      overCap: 1
    })
  })
})

describe('the vocabulary cap', () => {
  it('keeps 2000 entries, enough for a generated pronunciation map', () => {
    const terms = Array.from({ length: 2100 }, (_, i) => ({ term: `t${i}`, heardAs: `h${i}` }))
    expect(normalizeDictationTerms(terms)).toHaveLength(2000)
  })
})
