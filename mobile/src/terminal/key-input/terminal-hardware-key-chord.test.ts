import { describe, expect, it } from 'vitest'
import { TERMINAL_KITTY_ALT_ENTER_INPUT } from '../../../../src/shared/terminal/protocol/input-modes/terminal-modified-enter-encoding'
import {
  isHangulText,
  resolveTerminalHardwareKey,
  type TerminalHardwareKeyContext,
  type TerminalHardwareKeyDecision,
  type TerminalHardwareKeyEvent
} from './terminal-hardware-key-chord'

const IOS: TerminalHardwareKeyContext = {
  os: 'ios',
  hardwareKeyboard: false,
  composing: false,
  hangulComposition: false
}
const HARDWARE: TerminalHardwareKeyContext = { ...IOS, hardwareKeyboard: true }

function key(
  keyName: string,
  code: string,
  modifiers: Partial<Omit<TerminalHardwareKeyEvent, 'key' | 'code'>> = {}
): TerminalHardwareKeyEvent {
  return {
    key: keyName,
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    altGraph: false,
    ...modifiers
  }
}

function bytes(decision: TerminalHardwareKeyDecision): string | null {
  return decision.kind === 'send' ? decision.input.bytes : null
}

describe('resolveTerminalHardwareKey', () => {
  it('sends Esc, Tab, Shift+Tab and the vertical arrows', () => {
    expect(bytes(resolveTerminalHardwareKey(key('Escape', 'Escape'), IOS))).toBe('\x1b')
    expect(bytes(resolveTerminalHardwareKey(key('Tab', 'Tab'), IOS))).toBe('\t')
    expect(bytes(resolveTerminalHardwareKey(key('Tab', 'Tab', { shiftKey: true }), IOS))).toBe(
      '\x1b[Z'
    )
    expect(bytes(resolveTerminalHardwareKey(key('ArrowUp', 'ArrowUp'), IOS))).toBe('\x1b[A')
    expect(bytes(resolveTerminalHardwareKey(key('ArrowDown', 'ArrowDown'), IOS))).toBe('\x1b[B')
  })

  it('ends the field session behind every key it sends', () => {
    const decision = resolveTerminalHardwareKey(key('Escape', 'Escape'), IOS)
    expect(decision).toEqual({ kind: 'send', input: { bytes: '\x1b', endsFieldSession: true } })
  })

  it('leaves editing keys to the field without a hardware keyboard', () => {
    for (const name of ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      expect(resolveTerminalHardwareKey(key(name, name), IOS)).toEqual({ kind: 'pass' })
    }
    expect(resolveTerminalHardwareKey(key('Enter', 'Enter'), IOS)).toEqual({ kind: 'pass' })
  })

  it('leaves Backspace to the field in both modes, so one press deletes one character', () => {
    for (const context of [IOS, HARDWARE]) {
      expect(resolveTerminalHardwareKey(key('Backspace', 'Backspace'), context)).toEqual({
        kind: 'pass'
      })
      expect(
        resolveTerminalHardwareKey(key('Backspace', 'Backspace', { shiftKey: true }), context)
      ).toEqual({ kind: 'pass' })
      expect(
        resolveTerminalHardwareKey(key('Backspace', 'Backspace', { repeat: true }), context)
      ).toEqual({ kind: 'pass' })
    }
  })

  it('sends forward delete without ending the field session, since it edits past the cursor', () => {
    expect(resolveTerminalHardwareKey(key('Delete', 'Delete'), HARDWARE)).toEqual({
      kind: 'send',
      input: { bytes: '\x1b[3~' }
    })
  })

  it('sends caret keys straight to the terminal with a hardware keyboard', () => {
    expect(bytes(resolveTerminalHardwareKey(key('Delete', 'Delete'), HARDWARE))).toBe('\x1b[3~')
    expect(bytes(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft'), HARDWARE))).toBe(
      '\x1b[D'
    )
    expect(bytes(resolveTerminalHardwareKey(key('ArrowRight', 'ArrowRight'), HARDWARE))).toBe(
      '\x1b[C'
    )
    expect(bytes(resolveTerminalHardwareKey(key('Home', 'Home'), HARDWARE))).toBe('\x1b[H')
    expect(bytes(resolveTerminalHardwareKey(key('End', 'End'), HARDWARE))).toBe('\x1b[F')
    // Return still submits through the field, which commits held text first.
    expect(resolveTerminalHardwareKey(key('Enter', 'Enter'), HARDWARE)).toEqual({ kind: 'pass' })
  })

  it('maps Ctrl+letters, Ctrl+Space and the Ctrl symbol keys', () => {
    const ctrl = { ctrlKey: true }
    expect(bytes(resolveTerminalHardwareKey(key('c', 'KeyC', ctrl), IOS))).toBe('\x03')
    expect(bytes(resolveTerminalHardwareKey(key('d', 'KeyD', ctrl), IOS))).toBe('\x04')
    expect(bytes(resolveTerminalHardwareKey(key(' ', 'Space', ctrl), IOS))).toBe('\x00')
    expect(bytes(resolveTerminalHardwareKey(key('[', 'BracketLeft', ctrl), IOS))).toBe('\x1b')
    expect(bytes(resolveTerminalHardwareKey(key(']', 'BracketRight', ctrl), IOS))).toBe('\x1d')
    expect(bytes(resolveTerminalHardwareKey(key('\\', 'Backslash', ctrl), IOS))).toBe('\x1c')
    expect(bytes(resolveTerminalHardwareKey(key('/', 'Slash', ctrl), IOS))).toBe('\x1f')
    expect(
      bytes(resolveTerminalHardwareKey(key('_', 'Minus', { ctrlKey: true, shiftKey: true }), IOS))
    ).toBe('\x1f')
  })

  it('reads the physical key for Ctrl chords typed under the Korean layout', () => {
    expect(bytes(resolveTerminalHardwareKey(key('ㅊ', 'KeyC', { ctrlKey: true }), IOS))).toBe(
      '\x03'
    )
    expect(bytes(resolveTerminalHardwareKey(key('ㄱ', 'KeyR', { ctrlKey: true }), IOS))).toBe(
      '\x12'
    )
  })

  it('treats Option as Meta on the physical key, as desktop does for a US layout', () => {
    const alt = { altKey: true }
    // Option+B types ∫ on an Apple layout; Meta reads the key under it.
    expect(bytes(resolveTerminalHardwareKey(key('∫', 'KeyB', alt), IOS))).toBe('\x1bb')
    expect(bytes(resolveTerminalHardwareKey(key('Dead', 'KeyE', alt), IOS))).toBe('\x1be')
    expect(bytes(resolveTerminalHardwareKey(key('.', 'Period', alt), IOS))).toBe('\x1b.')
    expect(
      bytes(resolveTerminalHardwareKey(key('Ç', 'KeyC', { altKey: true, shiftKey: true }), IOS))
    ).toBe('\x1bC')
    expect(
      bytes(resolveTerminalHardwareKey(key('c', 'KeyC', { altKey: true, ctrlKey: true }), IOS))
    ).toBe('\x1b\x03')
    expect(bytes(resolveTerminalHardwareKey(key('Escape', 'Escape', alt), IOS))).toBe('\x1b\x1b')
    // Alt+Enter carries upstream's placeholder; the send path encodes it for the pane's modes (ESC CR by default).
    expect(bytes(resolveTerminalHardwareKey(key('Enter', 'Enter', alt), IOS))).toBe(
      TERMINAL_KITTY_ALT_ENTER_INPUT
    )
  })

  it('sends Option word editing with xterm native forms as variants', () => {
    const alt = { altKey: true }
    expect(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft', alt), IOS)).toEqual({
      kind: 'send',
      input: {
        bytes: '\x1bb',
        variants: { kitty: '\x1b[1;3D', windowsHost: '\x1b[1;3D' },
        endsFieldSession: true
      }
    })
    expect(bytes(resolveTerminalHardwareKey(key('ArrowRight', 'ArrowRight', alt), IOS))).toBe(
      '\x1bf'
    )
    expect(resolveTerminalHardwareKey(key('Backspace', 'Backspace', alt), IOS)).toEqual({
      kind: 'send',
      input: { bytes: '\x1b\x7f', variants: { kitty: '\x1b\x7f' }, endsFieldSession: true }
    })
    expect(resolveTerminalHardwareKey(key('Delete', 'Delete', alt), IOS)).toEqual({
      kind: 'send',
      input: {
        bytes: '\x1bd',
        variants: { kitty: '\x1b[3;3~', altScreen: '\x1b[3;3~' },
        endsFieldSession: true
      }
    })
    expect(bytes(resolveTerminalHardwareKey(key('ArrowUp', 'ArrowUp', alt), IOS))).toBe('\x1b[1;3A')
  })

  it('maps Cmd line editing and Cmd terminal commands', () => {
    const cmd = { metaKey: true }
    expect(bytes(resolveTerminalHardwareKey(key('Backspace', 'Backspace', cmd), IOS))).toBe('\x15')
    expect(bytes(resolveTerminalHardwareKey(key('Delete', 'Delete', cmd), IOS))).toBe('\x0b')
    expect(bytes(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft', cmd), IOS))).toBe('\x01')
    expect(bytes(resolveTerminalHardwareKey(key('ArrowRight', 'ArrowRight', cmd), IOS))).toBe(
      '\x05'
    )
    expect(resolveTerminalHardwareKey(key('ArrowUp', 'ArrowUp', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'scrollToTop'
    })
    expect(resolveTerminalHardwareKey(key('ArrowDown', 'ArrowDown', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'scrollToBottom'
    })
    expect(resolveTerminalHardwareKey(key('v', 'KeyV', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'paste'
    })
    // Under the Korean layout Cmd+V reports ㅍ.
    expect(resolveTerminalHardwareKey(key('ㅍ', 'KeyV', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'paste'
    })
    expect(resolveTerminalHardwareKey(key('k', 'KeyK', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'clear'
    })
    expect(resolveTerminalHardwareKey(key('a', 'KeyA', cmd), IOS)).toEqual({
      kind: 'command',
      command: 'selectAll'
    })
    expect(
      resolveTerminalHardwareKey(key('v', 'KeyV', { metaKey: true, repeat: true }), IOS)
    ).toEqual({ kind: 'consume' })
  })

  it('leaves Cmd+C and the shell key commands to the system', () => {
    const cmd = { metaKey: true }
    for (const [name, code] of [
      ['c', 'KeyC'],
      ['w', 'KeyW'],
      ['j', 'KeyJ'],
      ['1', 'Digit1']
    ]) {
      expect(resolveTerminalHardwareKey(key(name, code, cmd), IOS)).toEqual({ kind: 'pass' })
    }
    expect(resolveTerminalHardwareKey(key('1', 'Digit1', { ctrlKey: true }), IOS)).not.toEqual({
      kind: 'command'
    })
  })

  it('repeats held keys', () => {
    const held = { repeat: true }
    expect(bytes(resolveTerminalHardwareKey(key('ArrowUp', 'ArrowUp', held), IOS))).toBe('\x1b[A')
    expect(bytes(resolveTerminalHardwareKey(key('Delete', 'Delete', held), HARDWARE))).toBe(
      '\x1b[3~'
    )
    expect(
      bytes(resolveTerminalHardwareKey(key('h', 'KeyH', { ctrlKey: true, repeat: true }), IOS))
    ).toBe('\x08')
  })

  it('lets a Hangul word take its own editing keys, and sends chords through it', () => {
    const korean = { ...HARDWARE, composing: true, hangulComposition: true }
    expect(resolveTerminalHardwareKey(key('Backspace', 'Backspace'), korean)).toEqual({
      kind: 'pass'
    })
    expect(resolveTerminalHardwareKey(key('Enter', 'Enter'), korean)).toEqual({ kind: 'pass' })
    expect(resolveTerminalHardwareKey(key('ㄴ', 'KeyS'), korean)).toEqual({ kind: 'pass' })
    expect(resolveTerminalHardwareKey(key(' ', 'Space'), korean)).toEqual({ kind: 'pass' })
    expect(bytes(resolveTerminalHardwareKey(key('Escape', 'Escape'), korean))).toBe('\x1b')
    expect(bytes(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft'), korean))).toBe('\x1b[D')
    expect(bytes(resolveTerminalHardwareKey(key('ㅊ', 'KeyC', { ctrlKey: true }), korean))).toBe(
      '\x03'
    )
    // WebKit can report the key an input method processed as Process; the physical code names it.
    expect(bytes(resolveTerminalHardwareKey(key('Process', 'Escape'), korean))).toBe('\x1b')
  })

  it('leaves every key to a Japanese or Chinese candidate window', () => {
    const japanese = { ...HARDWARE, composing: true, hangulComposition: false }
    for (const [name, code] of [
      ['Escape', 'Escape'],
      ['ArrowLeft', 'ArrowLeft'],
      ['Tab', 'Tab']
    ]) {
      expect(resolveTerminalHardwareKey(key(name, code), japanese)).toEqual({ kind: 'pass' })
    }
  })

  it('maps Ctrl+←/→ to word motion off a Mac and keeps AltGraph text', () => {
    const android = { ...IOS, os: 'android' }
    expect(
      bytes(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft', { ctrlKey: true }), android))
    ).toBe('\x1bb')
    expect(
      bytes(resolveTerminalHardwareKey(key('ArrowLeft', 'ArrowLeft', { ctrlKey: true }), IOS))
    ).toBe('\x1b[1;5D')
    expect(
      resolveTerminalHardwareKey(
        key('@', 'KeyQ', { ctrlKey: true, altKey: true, altGraph: true }),
        IOS
      )
    ).toEqual({ kind: 'pass' })
    expect(resolveTerminalHardwareKey(key('v', 'KeyV', { metaKey: true }), android)).toEqual({
      kind: 'pass'
    })
  })
})

describe('isHangulText', () => {
  it('reads the last character', () => {
    expect(isHangulText('ls 한')).toBe(true)
    expect(isHangulText('ㅎ')).toBe(true)
    expect(isHangulText('한a')).toBe(false)
    expect(isHangulText('')).toBe(false)
    expect(isHangulText('日本')).toBe(false)
  })
})
