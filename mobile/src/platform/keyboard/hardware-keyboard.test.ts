import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const softKeyboard = vi.hoisted(() => ({
  height: 0,
  listeners: new Set<() => void>()
}))

vi.mock('./keyboard-occlusion', () => ({
  currentSoftKeyboardHeight: () => softKeyboard.height,
  subscribeSoftKeyboard: (onShow: () => void, onHide: () => void) => {
    const listener = (): void => (softKeyboard.height > 0 ? onShow() : onHide())
    softKeyboard.listeners.add(listener)
    return () => softKeyboard.listeners.delete(listener)
  }
}))

import {
  isHardwareKeyboardAttached,
  noteHardwareKeyEvent,
  publishNativeHardwareKeyboard,
  resetHardwareKeyboardForTests,
  subscribeHardwareKeyboard
} from './hardware-keyboard'

function moveSoftKeyboard(height: number): void {
  softKeyboard.height = height
  for (const listener of softKeyboard.listeners) {
    listener()
  }
}

afterEach(() => {
  resetHardwareKeyboardForTests()
  softKeyboard.height = 0
  softKeyboard.listeners.clear()
})

let clock = 10_000

function advance(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 10_000
  resetHardwareKeyboardForTests(() => clock)
})

describe('hardware keyboard detection', () => {
  it('starts detached and attaches on a physical keydown with no on-screen keyboard', () => {
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('reads the iPad shortcut bar as no on-screen keyboard', () => {
    softKeyboard.height = 69
    noteHardwareKeyEvent({ key: 'Escape', code: 'Escape' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  // The iPhone trace from 2026-12-04: the on-screen keyboard reports real codes for some keys.
  it('never enters under an iPhone on-screen keyboard, through taps, Korean taps, Return and blur', () => {
    const changes = vi.fn()
    subscribeHardwareKeyboard(changes)
    publishNativeHardwareKeyboard(false)
    moveSoftKeyboard(328)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(false)
    for (let i = 0; i < 4; i += 1) {
      advance(400)
      noteHardwareKeyEvent({ key: 'ㅎ', code: 'Unidentified' })
      expect(isHardwareKeyboardAttached()).toBe(false)
    }
    noteHardwareKeyEvent({ key: 'Enter', code: 'Enter' })
    expect(isHardwareKeyboardAttached()).toBe(false)
    moveSoftKeyboard(0)
    expect(isHardwareKeyboardAttached()).toBe(false)
    expect(changes).not.toHaveBeenCalled()
  })

  it('never enters under a tall keyboard when the shell cannot tell either', () => {
    subscribeHardwareKeyboard(() => {})
    moveSoftKeyboard(328)
    noteHardwareKeyEvent({ key: 'Enter', code: 'Enter' })
    moveSoftKeyboard(0)
    expect(isHardwareKeyboardAttached()).toBe(false)
  })

  it('leaves at once when the occlusion grows tall in the mode', () => {
    subscribeHardwareKeyboard(() => {})
    moveSoftKeyboard(69)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    moveSoftKeyboard(328)
    expect(isHardwareKeyboardAttached()).toBe(false)
    // Closing it does not bring the mode back; a new physical key under the short bar does.
    moveSoftKeyboard(0)
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('leaves on an on-screen keydown a moment after the last physical one', () => {
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    noteHardwareKeyEvent({ key: 'a', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    advance(2_000)
    noteHardwareKeyEvent({ key: 'Process', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    noteHardwareKeyEvent({ key: 'a', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(false)
  })

  it('follows the shell: connected enters under any occlusion, a disconnect leaves', () => {
    subscribeHardwareKeyboard(() => {})
    moveSoftKeyboard(328)
    publishNativeHardwareKeyboard(true)
    expect(isHardwareKeyboardAttached()).toBe(true)
    moveSoftKeyboard(69)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    publishNativeHardwareKeyboard(false)
    expect(isHardwareKeyboardAttached()).toBe(false)
  })

  it("does not let a shell's false at launch veto a physical key under the short bar", () => {
    publishNativeHardwareKeyboard(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })
})
