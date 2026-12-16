import { describe, expect, it } from 'vitest'
import { normalizeQuietStopMs } from './dictation-quiet-stop'

describe('normalizeQuietStopMs', () => {
  it('is off for anything that is not a number, and holds a saved window to its range', () => {
    expect(normalizeQuietStopMs(undefined)).toBeNull()
    expect(normalizeQuietStopMs(null)).toBeNull()
    expect(normalizeQuietStopMs('1000')).toBeNull()
    expect(normalizeQuietStopMs(1049)).toBe(1000)
    expect(normalizeQuietStopMs(50)).toBe(600)
    expect(normalizeQuietStopMs(99_999)).toBe(3000)
  })
})
