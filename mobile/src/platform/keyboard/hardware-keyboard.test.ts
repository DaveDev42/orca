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
  it('starts detached and attaches on a physical keydown', () => {
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('reads the iPad shortcut bar as no on-screen keyboard', () => {
    softKeyboard.height = 69
    noteHardwareKeyEvent({ key: 'Escape', code: 'Escape' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  // 1028 on a real iPad: a tall occlusion reading under a hardware keyboard kept the mode off.
  it('attaches on a physical keydown even while the reported frame is tall', () => {
    softKeyboard.height = 320
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('ignores on-screen keydowns right after a physical key, and leaves on them later', () => {
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    noteHardwareKeyEvent({ key: 'a', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    advance(2_000)
    noteHardwareKeyEvent({ key: 'Process', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    noteHardwareKeyEvent({ key: 'a', code: '' })
    expect(isHardwareKeyboardAttached()).toBe(false)
  })

  it('leaves when the on-screen keyboard frame grows tall after no physical key for a moment', () => {
    const changes = vi.fn()
    const unsubscribe = subscribeHardwareKeyboard(changes)
    moveSoftKeyboard(69)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(changes).toHaveBeenCalledTimes(1)
    // A resize right after a key is the shortcut bar, not an on-screen keyboard.
    moveSoftKeyboard(320)
    expect(isHardwareKeyboardAttached()).toBe(true)
    moveSoftKeyboard(69)
    advance(2_000)
    moveSoftKeyboard(320)
    expect(isHardwareKeyboardAttached()).toBe(false)
    moveSoftKeyboard(0)
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    unsubscribe()
  })

  it('stays attached under a steady tall frame, which no change announced', () => {
    softKeyboard.height = 320
    subscribeHardwareKeyboard(() => {})
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    advance(5_000)
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('follows the shell, whose false at launch does not veto a physical key', () => {
    publishNativeHardwareKeyboard(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    resetHardwareKeyboardForTests(() => clock)
    publishNativeHardwareKeyboard(true)
    expect(isHardwareKeyboardAttached()).toBe(true)
    // A real disconnect clears the keydown reading too.
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    publishNativeHardwareKeyboard(false)
    expect(isHardwareKeyboardAttached()).toBe(false)
    publishNativeHardwareKeyboard(true)
    expect(isHardwareKeyboardAttached()).toBe(true)
  })

  it('leaves for a real on-screen keyboard raised while the shell still sees the hardware one', () => {
    subscribeHardwareKeyboard(() => {})
    publishNativeHardwareKeyboard(true)
    advance(2_000)
    moveSoftKeyboard(320)
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
  })
})
