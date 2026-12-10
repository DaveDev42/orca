import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  Text: 'Text',
  View: 'View',
  StyleSheet: { create: (styles: unknown) => styles }
}))
vi.mock('../../../platform/host-os', () => ({ hostOs: () => 'ios' }))
vi.mock('../../../platform/keyboard/keyboard-occlusion', () => ({
  currentSoftKeyboardHeight: () => 0,
  subscribeSoftKeyboard: () => () => {}
}))

import { surfaceKeyboardLift } from './use-mobile-session-keyboard-lift'

describe('surfaceKeyboardLift', () => {
  it('keeps the soft keyboard lift when no hardware keyboard is attached', () => {
    expect(surfaceKeyboardLift(300, false, 320, 20)).toBe(300)
    expect(surfaceKeyboardLift(0, false, 0, 20)).toBe(0)
  })

  it('rises over the shortcut bar a hardware keyboard leaves, less the inset already below', () => {
    // The iPad trace: a 69 pt bar with a 20 pt home-indicator inset under the chat.
    expect(surfaceKeyboardLift(0, true, 69, 20)).toBe(49)
  })

  it('leaves no gap when the bar is hidden', () => {
    expect(surfaceKeyboardLift(0, true, 0, 20)).toBe(0)
  })

  it('caps a mostly off-screen keyboard frame at the bar height, as the dock reserve does', () => {
    expect(surfaceKeyboardLift(0, true, 400, 0)).toBe(90)
  })
})
