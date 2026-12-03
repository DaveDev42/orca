import { afterEach, describe, expect, it } from 'vitest'
import {
  readKeyboardTrace,
  resetKeyboardTraceForTests,
  setKeyboardTraceEnabled,
  traceKeyboard,
  traceKeyCode,
  traceSequenceName
} from './keyboard-trace'

afterEach(() => {
  resetKeyboardTraceForTests()
})

describe('keyboard trace', () => {
  it('names printable keys only as print unless a chord holds them', () => {
    const none = { ctrl: false, alt: false, meta: false }
    expect(traceKeyCode('KeyA', none)).toBe('print')
    expect(traceKeyCode('Digit1', none)).toBe('print')
    expect(traceKeyCode('Slash', none)).toBe('print')
    expect(traceKeyCode('KeyA', { ...none, ctrl: true })).toBe('KeyA')
    expect(traceKeyCode('Backspace', none)).toBe('Backspace')
    expect(traceKeyCode('ArrowUp', none)).toBe('ArrowUp')
  })

  it('names control sequences and never echoes text', () => {
    expect(traceSequenceName('\x7f')).toBe('DEL')
    expect(traceSequenceName('\x1b')).toBe('ESC')
    expect(traceSequenceName('\x03')).toBe('^C')
    expect(traceSequenceName('\x1b[A')).toBe('CSI A')
    expect(traceSequenceName('\x1b[3~')).toBe('CSI 3~')
    expect(traceSequenceName('\x1bOA')).toBe('SS3 A')
    expect(traceSequenceName('\x1bb')).toBe('ESC+key')
    expect(traceSequenceName('\x1b\x7f')).toBe('ESC DEL')
    expect(traceSequenceName('a')).toBe('text')
    expect(traceSequenceName('hello')).toBe('bytes(5)')
    expect(traceSequenceName('\x1b[200~secret')).toBe('esc-seq(12)')
  })

  it('keeps a numbered ring and stays silent when off', () => {
    traceKeyboard('a')
    traceKeyboard('b', { n: 1 })
    const read = readKeyboardTrace(1, 0)
    expect(read.lines.map((line) => line.text)).toEqual(['{"e":"b","n":1}'])
    setKeyboardTraceEnabled(false)
    traceKeyboard('c')
    expect(readKeyboardTrace(0, 0).lastStep).toBe(2)
  })
})
