// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { playDictationCue, resetDictationCueContext } from './dictation-cues'
import { useDictationCues } from './use-dictation-cues'

afterEach(resetDictationCueContext)

describe('playDictationCue', () => {
  it('never throws when audio cannot start', () => {
    expect(() =>
      playDictationCue('start', () => {
        throw new Error('no audio device')
      })
    ).not.toThrow()
  })
})

describe('useDictationCues', () => {
  it('plays start as recording begins and stop as it ends, and nothing when off', () => {
    const play = vi.fn()
    const { rerender } = renderHook(({ recording, on }) => useDictationCues(recording, on, play), {
      initialProps: { recording: false, on: true }
    })
    expect(play).not.toHaveBeenCalled()
    rerender({ recording: true, on: true })
    rerender({ recording: true, on: true })
    rerender({ recording: false, on: true })
    expect(play.mock.calls).toEqual([['start'], ['stop']])
    rerender({ recording: true, on: false })
    rerender({ recording: false, on: false })
    expect(play).toHaveBeenCalledTimes(2)
  })
})
