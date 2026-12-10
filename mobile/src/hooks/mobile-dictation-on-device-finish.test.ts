import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishWithin, PHONE_FINAL_WAIT_MS } from './mobile-dictation-on-device-finish'

const final = { text: 'final words', failure: null }

function later<T>(ms: number, value: T): Promise<T> {
  // ast-grep-ignore: test-no-real-time-wait -- every test drives this timer with vi.useFakeTimers
  return new Promise((resolve) => setTimeout(() => resolve(value), ms))
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('finishWithin', () => {
  it('takes the final when it lands inside the bound', async () => {
    const result = finishWithin(later(400, final), PHONE_FINAL_WAIT_MS, () => 'so far')
    await vi.advanceTimersByTimeAsync(400)
    await expect(result).resolves.toEqual({ kind: 'final', finished: final })
  })

  it('commits the text so far once the bound passes', async () => {
    const result = finishWithin(later(5_000, final), PHONE_FINAL_WAIT_MS, () => ' heard so far ')
    await vi.advanceTimersByTimeAsync(PHONE_FINAL_WAIT_MS)
    await expect(result).resolves.toEqual({ kind: 'timeout', text: 'heard so far' })
  })

  it('keeps waiting for the final when nothing was heard yet', async () => {
    const result = finishWithin(later(5_000, final), PHONE_FINAL_WAIT_MS, () => '  ')
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(result).resolves.toEqual({ kind: 'final', finished: final })
  })

  it('waits however long the final takes without a bound', async () => {
    const result = finishWithin(later(9_000, final), null, () => 'so far')
    await vi.advanceTimersByTimeAsync(9_000)
    await expect(result).resolves.toEqual({ kind: 'final', finished: final })
  })
})
