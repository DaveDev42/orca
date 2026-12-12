// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DICTATION_CUE_TONES, playDictationCue, resetDictationCueContext } from './dictation-cues'
import { useDictationCues } from './use-dictation-cues'

afterEach(resetDictationCueContext)

function fakeContext() {
  const ramps: [number, number][] = []
  const frequencies: number[] = []
  const stops: number[] = []
  const param = () => ({
    setValueAtTime: (value: number) => frequencies.push(value),
    linearRampToValueAtTime: (value: number, at: number) => ramps.push([value, at])
  })
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn(), addEventListener: vi.fn() })
  const context = {
    currentTime: 10,
    destination: {},
    state: 'running',
    resume: vi.fn(async () => {}),
    createOscillator: () => ({
      ...node(),
      type: 'square',
      frequency: param(),
      start: vi.fn(),
      stop: (at: number) => stops.push(at)
    }),
    createGain: () => ({ ...node(), gain: param() })
  }
  return { context, ramps, frequencies, stops }
}

describe('playDictationCue', () => {
  it("plays the phone's tones: a longer, louder start and a shorter, softer stop", () => {
    const fake = fakeContext()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake implements every member playDictationCue calls.
    playDictationCue('start', () => fake.context as never)
    expect(fake.frequencies[0]).toBe(880)
    expect(fake.stops[0]).toBeCloseTo(10 + DICTATION_CUE_TONES.start.seconds)
    expect(Math.max(...fake.ramps.map(([value]) => value))).toBe(0.12)
    playDictationCue('stop')
    expect(fake.frequencies).toContain(660)
    expect(fake.stops[1]).toBeCloseTo(10 + 0.08)
  })

  it('never throws when audio cannot start', () => {
    expect(() =>
      playDictationCue('start', () => {
        throw new Error('no audio device')
      })
    ).not.toThrow()
  })
})

describe('useDictationCues', () => {
  it('plays start as recording begins and stop as it ends, and nothing when muted', () => {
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
