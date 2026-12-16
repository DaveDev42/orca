import { describe, expect, it } from 'vitest'
import {
  QUIET_STOP_CALIBRATION_MS,
  QUIET_STOP_NO_SPEECH_MS,
  QUIET_STOP_SETTLE_MS,
  createQuietStopVad
} from './dictation-quiet-stop-vad'

const FRAME_MS = 50
const FRAME_SAMPLES = 800
// Quiet before the first word: the settle skip, the calibration, and a little measured floor.
const PRELUDE_MS = QUIET_STOP_SETTLE_MS + QUIET_STOP_CALIBRATION_MS + 200

// Deterministic pseudo-noise so the tests do not flake.
function noiseFrame(rms: number, seed: number): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES)
  let state = seed * 2654435761 + 1
  for (let i = 0; i < FRAME_SAMPLES; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    // Uniform in [-1, 1) has RMS 1/sqrt(3).
    frame[i] = ((state / 0xffffffff) * 2 - 1) * rms * Math.sqrt(3)
  }
  return frame
}

type Scene = { floor: number; speech: number }

// Relative frame RMS of speech (syllables and word gaps); constant-level audio would read as a hum.
const SPEECH_ENVELOPE = [
  1.3, 1.2, 3.6, 1.9, 1.3, 0.1, 0.1, 2.5, 2.4, 0.7, 0.1, 1.8, 1.6, 1.2, 0.2, 0.9
]

/** Streams the parts through one detector; returns the times (ms) at which it reported an end. */
function run(
  scene: Scene,
  parts: readonly (readonly ['floor' | 'speech', number])[],
  silenceMs?: number
): number[] {
  const vad = createQuietStopVad()
  if (silenceMs !== undefined) {
    vad.setSilenceMs(silenceMs)
  }
  const ends: number[] = []
  let t = 0
  let seed = 1
  for (const [kind, ms] of parts) {
    for (let i = 0; i < ms / FRAME_MS; i += 1) {
      const level =
        kind === 'speech' ? scene.speech * SPEECH_ENVELOPE[i % SPEECH_ENVELOPE.length] : scene.floor
      seed += 1
      t += FRAME_MS
      if (vad.push(noiseFrame(level, seed), FRAME_MS)) {
        ends.push(t)
      }
    }
  }
  return ends
}

const QUIET: Scene = { floor: 0.004, speech: 0.08 }
const NOISY: Scene = { floor: 0.03, speech: 0.14 }
const SPOKEN_UNTIL = PRELUDE_MS + 2000

describe('createQuietStopVad', () => {
  const spoken = [
    ['floor', PRELUDE_MS],
    ['speech', 2000],
    ['floor', 4000]
  ] as const

  it('ends once, after the quiet window it is given', () => {
    for (const window of [1000, 1600]) {
      const ends = run(QUIET, spoken, window)
      expect(ends).toHaveLength(1)
      expect(ends[0] - SPOKEN_UNTIL).toBeGreaterThanOrEqual(window - 300)
      expect(ends[0] - SPOKEN_UNTIL).toBeLessThan(window + 200)
    }
  })

  it('ends after speech over a loud steady noise floor', () => {
    const ends = run(NOISY, [
      ['floor', PRELUDE_MS],
      ['speech', 2000],
      ['floor', 5000]
    ])
    expect(ends).toHaveLength(1)
    expect(ends[0] - SPOKEN_UNTIL).toBeLessThan(2500)
  })

  it('keeps going through pauses shorter than the window', () => {
    const ends = run(QUIET, [
      ['floor', PRELUDE_MS],
      ['speech', 1500],
      ['floor', 900],
      ['speech', 1500],
      ['floor', 900],
      ['speech', 1500]
    ])
    expect(ends).toEqual([])
  })

  it('does not take a short click for speech', () => {
    const ends = run(QUIET, [
      ['floor', PRELUDE_MS],
      ['speech', 100],
      ['floor', 3000]
    ])
    expect(ends).toEqual([])
  })

  it('ends when nobody speaks for the no-speech window, so a mic opened by mistake stops', () => {
    const ends = run(QUIET, [['floor', PRELUDE_MS + QUIET_STOP_NO_SPEECH_MS + 1000]])
    expect(ends).toHaveLength(1)
  })

  it('can be reset and then ends again', () => {
    const vad = createQuietStopVad()
    const feed = (kind: 'floor' | 'speech', ms: number): boolean[] =>
      Array.from({ length: ms / FRAME_MS }, (_, i) =>
        vad.push(
          noiseFrame(
            kind === 'speech'
              ? QUIET.speech * SPEECH_ENVELOPE[i % SPEECH_ENVELOPE.length]
              : QUIET.floor,
            i + 2
          ),
          FRAME_MS
        )
      )
    feed('floor', PRELUDE_MS)
    feed('speech', 2000)
    expect(feed('floor', 3000).filter(Boolean)).toHaveLength(1)
    vad.reset()
    feed('floor', PRELUDE_MS)
    feed('speech', 2000)
    expect(feed('floor', 3000).filter(Boolean)).toHaveLength(1)
  })
})
