// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../platform/keyboard/keyboard-occlusion', () => ({
  currentSoftKeyboardHeight: () => 0,
  subscribeSoftKeyboard: () => () => {}
}))

import {
  publishNativeHardwareKeyboard,
  resetHardwareKeyboardForTests
} from '../../platform/keyboard/hardware-keyboard'
import {
  readKeyboardTrace,
  resetKeyboardTraceForTests
} from '../../platform/keyboard/keyboard-trace'
import { installTerminalStrayKeyRedirect } from './terminal-stray-key-redirect'

// The 12-23 iPad trace: after a toolbar tap, hardware keys reached the page aimed at a button while
// the terminal was on screen, and every one was dropped.
let uninstall: () => void = () => {}
let active = true

function setup(): { field: HTMLInputElement; button: HTMLButtonElement; typed: string[] } {
  document.body.innerHTML =
    '<button>Tabs</button><input aria-label="Live terminal input"><textarea></textarea><div role="dialog"><button>OK</button></div>'
  const field = document.querySelector('input')!
  const button = document.querySelector('button')!
  // happy-dom lays nothing out; the field is on screen for these tests.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the redirect reads only the list's length.
  field.getClientRects = () => [{}] as unknown as DOMRectList
  const typed: string[] = []
  field.addEventListener('input', (event) => {
    if (event instanceof InputEvent) {
      typed.push(event.data ?? '')
    }
  })
  // The field's own chord handling: Escape becomes a terminal key.
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      typed.push('<esc>')
      event.preventDefault()
    }
  })
  uninstall = installTerminalStrayKeyRedirect(document, {
    field: () => field,
    active: () => active
  })
  return { field, button, typed }
}

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    bubbles: true,
    cancelable: true,
    ...init
  })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  resetHardwareKeyboardForTests()
  resetKeyboardTraceForTests()
  publishNativeHardwareKeyboard(true)
  active = true
})

afterEach(() => {
  uninstall()
  document.body.innerHTML = ''
})

describe('stray hardware keys go to the terminal', () => {
  it('moves a letter typed on a focused button into the live field', () => {
    const { field, button, typed } = setup()
    button.focus()
    const event = press(button, 'p')
    expect(document.activeElement).toBe(field)
    expect(typed).toEqual(['p'])
    expect(field.value).toBe('p')
    expect(event.defaultPrevented).toBe(true)
    const lines = readKeyboardTrace(0, 0).lines.map((line) => JSON.parse(line.text))
    expect(lines.find((line) => line.e === 'stray-key-redirect')).toMatchObject({
      from: 'button',
      handled: 'text'
    })
  })

  it('replays Escape on the field so its key handling sends it', () => {
    const { field, typed } = setup()
    const event = press(document.body, 'Escape')
    expect(document.activeElement).toBe(field)
    expect(typed).toEqual(['<esc>'])
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves Enter and Space to the focused button, Cmd chords to the system', () => {
    const { field, button, typed } = setup()
    button.focus()
    press(button, 'Enter')
    press(button, ' ', { code: 'Space' })
    press(button, 'k', { metaKey: true })
    press(button, 'Shift', { code: 'ShiftLeft' })
    expect(document.activeElement).toBe(button)
    expect(typed).toEqual([])
    expect(field.value).toBe('')
  })

  it('leaves text fields, dialogs and an inactive terminal alone', () => {
    const { typed } = setup()
    press(document.querySelector('textarea')!, 'a')
    press(document.querySelector('[role="dialog"] button')!, 'a')
    active = false
    press(document.body, 'a')
    expect(typed).toEqual([])
  })

  it('does nothing without a hardware keyboard', () => {
    publishNativeHardwareKeyboard(false)
    const { button, typed } = setup()
    button.focus()
    press(button, 'a')
    expect(document.activeElement).toBe(button)
    expect(typed).toEqual([])
  })
})
