import { afterEach, describe, expect, it, vi } from 'vitest'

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

  it('ignores on-screen keyboard keydowns, which carry no physical code', () => {
    noteHardwareKeyEvent({ key: 'a', code: '' })
    noteHardwareKeyEvent({ key: 'Unidentified', code: 'Unidentified' })
    softKeyboard.height = 320
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(false)
  })

  it('detaches when an on-screen keyboard opens and stays detached after it closes', () => {
    const changes = vi.fn()
    const unsubscribe = subscribeHardwareKeyboard(changes)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(changes).toHaveBeenCalledTimes(1)
    moveSoftKeyboard(320)
    expect(isHardwareKeyboardAttached()).toBe(false)
    moveSoftKeyboard(0)
    expect(isHardwareKeyboardAttached()).toBe(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(true)
    unsubscribe()
  })

  it('follows the shell when it can see the keyboard, under a raised on-screen keyboard too', () => {
    publishNativeHardwareKeyboard(true)
    expect(isHardwareKeyboardAttached()).toBe(true)
    softKeyboard.height = 320
    expect(isHardwareKeyboardAttached()).toBe(false)
    softKeyboard.height = 0
    expect(isHardwareKeyboardAttached()).toBe(true)
    publishNativeHardwareKeyboard(false)
    noteHardwareKeyEvent({ key: 'a', code: 'KeyA' })
    expect(isHardwareKeyboardAttached()).toBe(false)
    publishNativeHardwareKeyboard(null)
    expect(isHardwareKeyboardAttached()).toBe(true)
  })
})
