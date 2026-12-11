// @vitest-environment happy-dom
// The live field's capture-phase keydown is where an iPad keyboard's chords meet the terminal.
// Drive it with the keydown and composition events WebKit dispatches.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextInputInstance } from 'react-native'
import type { TerminalHardwareKeyCommand } from '../key-input/terminal-hardware-key-chord'
import type { TerminalLiveAccessoryInput } from './terminal-live-accessory-input'
import { bindTerminalTextFieldSubmit } from './terminal-text-field-submit-binding.web'
import {
  readKeyboardTrace,
  resetKeyboardTraceForTests
} from '../../platform/keyboard/keyboard-trace'

vi.mock('../../platform/host-os', () => ({ hostOs: () => 'ios' }))

let field: HTMLInputElement
let sent: string[]
let commands: TerminalHardwareKeyCommand[]
let committed: string[]
let hardware: boolean
let unbind: () => void

beforeEach(() => {
  field = document.createElement('input')
  document.body.append(field)
  sent = []
  commands = []
  committed = []
  hardware = false
  unbind = bindTerminalTextFieldSubmit(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RN Web's TextInput ref is the DOM field
    field as unknown as TextInputInstance,
    () => sent.push('<submit>'),
    (input: TerminalLiveAccessoryInput) => {
      sent.push(input.bytes)
      return true
    },
    (text) => committed.push(text),
    {
      hardwareKeyboard: () => hardware,
      onKeyCommand: (command) => {
        commands.push(command)
        return true
      }
    }
  )
})

afterEach(() => {
  unbind()
  field.remove()
})

function press(init: KeyboardEventInit & { keyCode?: number }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (init.keyCode !== undefined) {
    Object.defineProperty(event, 'keyCode', { value: init.keyCode })
  }
  field.dispatchEvent(event)
  return event
}

function compose(text: string): void {
  field.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }))
  field.value = text
}

describe('hardware chords on the live field', () => {
  it('sends Esc, Ctrl+C and Option-as-Meta and cancels the keydown', () => {
    expect(press({ key: 'Escape', code: 'Escape' }).defaultPrevented).toBe(true)
    press({ key: 'c', code: 'KeyC', ctrlKey: true })
    press({ key: '∫', code: 'KeyB', altKey: true })
    press({ key: ' ', code: 'Space', ctrlKey: true })
    expect(sent).toEqual(['\x1b', '\x03', '\x1bb', '\x00'])
  })

  it('leaves the caret keys to the field until a hardware keyboard is attached', () => {
    field.value = 'ls'
    expect(press({ key: 'Backspace', code: 'Backspace' }).defaultPrevented).toBe(false)
    expect(press({ key: 'ArrowLeft', code: 'ArrowLeft' }).defaultPrevented).toBe(false)
    hardware = true
    expect(press({ key: 'ArrowLeft', code: 'ArrowLeft' }).defaultPrevented).toBe(true)
    expect(sent).toEqual(['\x1b[D'])
  })

  it('leaves Backspace to the field with a hardware keyboard too, so one press is one character', () => {
    hardware = true
    field.value = 'abc'
    expect(press({ key: 'Backspace', code: 'Backspace' }).defaultPrevented).toBe(false)
    expect(press({ key: 'Backspace', code: 'Backspace', repeat: true }).defaultPrevented).toBe(
      false
    )
    expect(sent).toEqual([])
  })

  it('runs Cmd terminal commands and leaves Cmd+C and Cmd+W to the system', () => {
    press({ key: 'v', code: 'KeyV', metaKey: true })
    press({ key: 'k', code: 'KeyK', metaKey: true })
    expect(press({ key: 'c', code: 'KeyC', metaKey: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'w', code: 'KeyW', metaKey: true }).defaultPrevented).toBe(false)
    press({ key: 'Backspace', code: 'Backspace', metaKey: true })
    expect(commands).toEqual(['paste', 'clear'])
    expect(sent).toEqual(['\x15'])
  })

  it('sends every repeat of a held key', () => {
    hardware = true
    for (let i = 0; i < 3; i += 1) {
      press({ key: 'ArrowDown', code: 'ArrowDown', repeat: i > 0 })
      press({ key: 'Delete', code: 'Delete', repeat: i > 0 })
    }
    expect(sent).toEqual(['\x1b[B', '\x1b[3~', '\x1b[B', '\x1b[3~', '\x1b[B', '\x1b[3~'])
  })
})

describe('chords during Hangul composition', () => {
  beforeEach(() => {
    hardware = true
  })

  it.each([
    ['Esc', { key: 'Escape', code: 'Escape' }, '\x1b'],
    ['Ctrl+C', { key: 'ㅊ', code: 'KeyC', ctrlKey: true }, '\x03'],
    ['Left', { key: 'ArrowLeft', code: 'ArrowLeft' }, '\x1b[D'],
    ['Up', { key: 'ArrowUp', code: 'ArrowUp' }, '\x1b[A'],
    ['a Process key', { key: 'Process', code: 'Escape' }, '\x1b']
  ])('sends %s through the word instead of dropping it', (_name, init, bytes) => {
    compose('한')
    const event = press({ ...init, isComposing: true, keyCode: 229 })
    expect(event.defaultPrevented).toBe(true)
    expect(sent).toEqual([bytes])
  })

  it('swallows the keydown Safari repeats once the composition has ended', () => {
    compose('한')
    press({ key: 'Escape', code: 'Escape', isComposing: true, keyCode: 229 })
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '한' }))
    const echo = press({ key: 'Escape', code: 'Escape', keyCode: 229 })
    expect(echo.defaultPrevented).toBe(true)
    expect(sent).toEqual(['\x1b'])
    // A later press of the same key is a press.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000)
    press({ key: 'Escape', code: 'Escape' })
    expect(sent).toEqual(['\x1b', '\x1b'])
    vi.restoreAllMocks()
  })

  it('leaves Backspace, Return and typing to the input method', () => {
    compose('한')
    expect(press({ key: 'Backspace', code: 'Backspace', isComposing: true }).defaultPrevented).toBe(
      false
    )
    expect(press({ key: 'Enter', code: 'Enter', isComposing: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'ㄱ', code: 'KeyR', isComposing: true }).defaultPrevented).toBe(false)
    expect(sent).toEqual([])
  })

  it('submits a composing Return through beforeinput, which commits the word first', () => {
    compose('한')
    field.dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'insertLineBreak', cancelable: true })
    )
    expect(sent).toEqual(['<submit>'])
  })

  it('reports the committed word when composition ends', () => {
    compose('한글')
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '한글' }))
    expect(committed).toEqual(['한글'])
  })

  it('keeps Japanese candidate keys with the input method', () => {
    compose('にほん')
    expect(
      press({ key: 'ArrowLeft', code: 'ArrowLeft', isComposing: true, keyCode: 229 })
        .defaultPrevented
    ).toBe(false)
    expect(press({ key: 'Escape', code: 'Escape', isComposing: true }).defaultPrevented).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('the keyboard trace', () => {
  beforeEach(() => {
    resetKeyboardTraceForTests()
  })

  it('records key classes, decisions and lengths, never what was typed', () => {
    hardware = true
    for (const [key, code] of [
      ['s', 'KeyS'],
      ['e', 'KeyE'],
      ['c', 'KeyC'],
      ['ㄱ', 'KeyR'],
      ['😀', '']
    ]) {
      press({ key, code })
      field.value += key
      field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: key }))
    }
    field.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }))
    field.dispatchEvent(new CompositionEvent('compositionupdate', { data: '한' }))
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '한' }))
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000)
    press({ key: 'Escape', code: 'Escape' })
    press({ key: 'c', code: 'KeyC', ctrlKey: true })
    const text = readKeyboardTrace(0, 0)
      .lines.map((line) => line.text)
      .join('\n')
    expect(text).not.toMatch(/:"(s|e|c|ㄱ|😀|한|sec)"/)
    expect(text).not.toMatch(/[ㄱ😀한]/u)
    expect(text).not.toContain('KeyS')
    expect(text).toContain('"code":"print"')
    expect(text).toContain('"seq":"ESC"')
    expect(text).toContain('"seq":"^C"')
    expect(text).toContain('"code":"KeyC"')
    expect(text).toContain('"dataLen":1')
    vi.restoreAllMocks()
  })

  it('opens the readout on Cmd+Ctrl+Option+K and sends nothing', () => {
    const event = press({ key: 'k', code: 'KeyK', metaKey: true, ctrlKey: true, altKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(sent).toEqual([])
  })
})
