// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { readKeyboardTrace, resetKeyboardTraceForTests } from './keyboard-trace'
import {
  focusTargetKind,
  resetKeyboardFocusTraceForTests,
  startKeyboardFocusTrace,
  traceTerminalTapFocus
} from './keyboard-focus-trace'

afterEach(() => {
  resetKeyboardTraceForTests()
  resetKeyboardFocusTraceForTests()
  document.body.innerHTML = ''
})

function events(): Array<Record<string, unknown>> {
  return readKeyboardTrace(0, 0).lines.map((line) => JSON.parse(line.text))
}

describe('keyboard focus trace', () => {
  it('names elements by kind, never by text', () => {
    document.body.innerHTML =
      '<input aria-label="Live terminal input" value="secret"><div class="orca-terminal-document-host"><textarea></textarea></div><textarea></textarea>'
    const [live, hostField, other] = Array.from(document.querySelectorAll('input, textarea'))
    expect(focusTargetKind(live)).toBe('live-field')
    expect(focusTargetKind(hostField)).toBe('terminal-textarea')
    expect(focusTargetKind(other)).toBe('field-textarea')
    expect(focusTargetKind(document.body)).toBe('body')
    expect(focusTargetKind(null)).toBe('none')
  })

  it('traces keys aimed away from the live field with their class only', () => {
    document.body.innerHTML = '<input aria-label="Live terminal input"><textarea></textarea>'
    startKeyboardFocusTrace(document)
    const live = document.querySelector('input')!
    const other = document.querySelector('textarea')!
    live.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }))
    other.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }))
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true })
    )
    const keys = events().filter((line) => line.e === 'doc-keydown')
    expect(keys.map((line) => [line.code, line.target])).toEqual([
      ['print', 'field-textarea'],
      ['Escape', 'body']
    ])
    expect(JSON.stringify(events())).not.toMatch(/"b"|"a"/)
  })

  it('traces focus moves and terminal taps with where focus is', () => {
    document.body.innerHTML = '<input aria-label="Live terminal input">'
    startKeyboardFocusTrace(document)
    document.querySelector('input')!.focus()
    traceTerminalTapFocus({ stage: 'tap', canSend: true })
    const lines = events()
    expect(lines.find((line) => line.e === 'focus-in')?.target).toBe('live-field')
    const tap = lines.find((line) => line.e === 'terminal-focus')
    expect(tap).toMatchObject({ stage: 'tap', canSend: true, active: 'live-field' })
  })
})
