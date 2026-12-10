/**
 * Byte fallbacks Orca's terminal sends for macOS editing chords xterm.js leaves unmapped or encodes
 * in a form readline ignores. The mobile page's hardware-keyboard path reads this table, which holds
 * the bytes the desktop keyboard policy sends, so an iPad keyboard edits a line the way a Mac one does.
 */

/** Cmd+⌫/⌦/←/→: readline kill to line start, kill to line end, line start, line end (iTerm2, Ghostty). */
const COMMAND_EDITING_INPUT: Readonly<Record<string, string>> = {
  Backspace: '\x15',
  Delete: '\x0b',
  ArrowLeft: '\x01',
  ArrowRight: '\x05'
}

/**
 * Option+⌫/⌦/←/→ with no kitty keyboard negotiated: readline word erase and word motion. ⌥⌦ mirrors
 * iTerm2's Natural Text Editing ESC d (#21491); ⌥←/→ is iTerm2's "Esc+" ESC b / ESC f.
 */
const OPTION_WORD_EDITING_INPUT: Readonly<Record<string, string>> = {
  Backspace: '\x1b\x7f',
  Delete: '\x1bd',
  ArrowLeft: '\x1bb',
  ArrowRight: '\x1bf'
}

/** Cmd+←/→ under a kitty-protocol TUI: Home/End, since it may bind Ctrl+A/E to app actions (such as DSH-TUI's dashboard). */
const KITTY_COMMAND_ARROW_INPUT: Readonly<Record<string, string>> = {
  ArrowLeft: '\x1b[H',
  ArrowRight: '\x1b[F'
}

export function terminalCommandEditingInput(
  key: string,
  kittyKeyboard = false
): string | undefined {
  return (kittyKeyboard ? KITTY_COMMAND_ARROW_INPUT[key] : undefined) ?? COMMAND_EDITING_INPUT[key]
}

export function terminalOptionWordEditingInput(key: string): string | undefined {
  return OPTION_WORD_EDITING_INPUT[key]
}

const PC_101_PUNCTUATION_BY_CODE: Readonly<Record<string, string>> = {
  Period: '.',
  Comma: ',',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: ' '
}

/** The unshifted US character of a physical key, whatever layout or input method is active. */
export function pc101CharacterForCode(code: string | undefined): string | undefined {
  if (!code) {
    return undefined
  }
  if (code.startsWith('Key') && code.length === 4) {
    return code.charAt(3).toLowerCase()
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.charAt(5)
  }
  return PC_101_PUNCTUATION_BY_CODE[code]
}
