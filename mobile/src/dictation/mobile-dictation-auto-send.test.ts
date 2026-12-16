import { describe, expect, it, vi } from 'vitest'
import {
  registerMobileDictationAutoSend,
  requestMobileDictationAutoSend
} from './mobile-dictation-auto-send'

describe('mobile dictation auto-send', () => {
  it('reaches only the composer registered for the draft, and never with empty words', () => {
    const first = vi.fn()
    const second = vi.fn()
    const unregisterFirst = registerMobileDictationAutoSend('draft-a', first)
    const unregisterSecond = registerMobileDictationAutoSend('draft-a', second)

    expect(requestMobileDictationAutoSend('draft-b', 'hello')).toBe(false)
    expect(requestMobileDictationAutoSend('draft-a', '  ')).toBe(false)
    expect(requestMobileDictationAutoSend('draft-a', 'hello')).toBe(true)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith('hello')

    // A stale unregister must not remove the composer that replaced it.
    unregisterFirst()
    expect(requestMobileDictationAutoSend('draft-a', 'again')).toBe(true)
    unregisterSecond()
    expect(requestMobileDictationAutoSend('draft-a', 'gone')).toBe(false)
  })
})
