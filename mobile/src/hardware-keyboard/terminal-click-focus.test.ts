import { describe, expect, it } from 'vitest'
import { focusesTerminalAfterClick } from './terminal-click-focus'

describe('focusesTerminalAfterClick', () => {
  it('focuses the field after a TUI click when a hardware keyboard is attached', () => {
    expect(focusesTerminalAfterClick({ click: true }, true)).toBe(true)
  })

  it('leaves the field alone under the soft keyboard, as upstream does', () => {
    expect(focusesTerminalAfterClick({ click: true }, false)).toBe(false)
  })

  it('ignores gesture input that is not a click', () => {
    expect(focusesTerminalAfterClick(undefined, true)).toBe(false)
    expect(focusesTerminalAfterClick({ click: false }, true)).toBe(false)
    expect(focusesTerminalAfterClick({}, true)).toBe(false)
  })
})
