import {
  encodeModifyOtherKeysEnter,
  encodeTerminalCtrlEnter,
  encodeTerminalShiftEnter,
  parseCompoundModifiedEnterModifier,
  TERMINAL_CSI_U_CTRL_ENTER_INPUT,
  TERMINAL_KITTY_ALT_ENTER_INPUT,
  TERMINAL_KITTY_SHIFT_ENTER_INPUT
} from '#shared/terminal/protocol/input-modes/terminal-modified-enter-encoding'
import type { TerminalModes } from '../webview/terminal-webview-contract'
import type { TerminalLiveAccessoryInput } from '../live-input/terminal-live-accessory-input'

// eslint-disable-next-line no-control-regex -- unmodified CSI cursor keys
const UNMODIFIED_CURSOR_KEY = /^\x1b\[([ABCDHF])$/

/** Encode a key the way desktop would for this pane's current modes and host. */
export function encodeTerminalKeyForModes(
  bytes: string,
  modes: TerminalModes | undefined,
  hostPlatform?: NodeJS.Platform
): string {
  if (bytes === TERMINAL_KITTY_SHIFT_ENTER_INPUT) {
    return encodeTerminalShiftEnter({
      canSendCsiU: (modes?.kittyKeyboardFlags ?? 0) > 0,
      modifyOtherKeys: modes?.modifyOtherKeys ?? 0
    })
  }
  // Like desktop: Kitty panes keep xterm's CSI 13;3u, armed modifyOtherKeys gets CSI 27;3;13~, else ESC CR.
  if (bytes === TERMINAL_KITTY_ALT_ENTER_INPUT) {
    if ((modes?.kittyKeyboardFlags ?? 0) > 0) {
      return bytes
    }
    return encodeModifyOtherKeysEnter(modes?.modifyOtherKeys ?? 0, 3) ?? '\x1b\r'
  }
  if (bytes === TERMINAL_CSI_U_CTRL_ENTER_INPUT) {
    // A Windows host's pane may be ConPTY; an unknown host keeps CR, the pre-CSI-u behaviour.
    const conptyPossible = hostPlatform === undefined || hostPlatform === 'win32'
    return encodeTerminalCtrlEnter(!conptyPossible || (modes?.kittyKeyboardFlags ?? 0) > 0)
  }
  const compoundEnterModifier = parseCompoundModifiedEnterModifier(bytes)
  if (compoundEnterModifier !== null) {
    if ((modes?.kittyKeyboardFlags ?? 0) > 0) {
      return bytes
    }
    const modifyOtherKeys = encodeModifyOtherKeysEnter(
      modes?.modifyOtherKeys ?? 0,
      compoundEnterModifier
    )
    if (modifyOtherKeys !== null) {
      return modifyOtherKeys
    }
    return ((compoundEnterModifier - 1) & 2) !== 0 ? '\x1b\r' : '\r'
  }
  // Match xterm's legacy encoder: DECCKM sends unmodified arrows, Home and End as SS3; its Kitty encoder keeps CSI.
  const legacyApplicationCursor =
    modes?.applicationCursorKeysMode === true && modes.kittyKeyboardFlags === 0
  const cursorKey = legacyApplicationCursor ? UNMODIFIED_CURSOR_KEY.exec(bytes) : null
  return cursorKey ? `\x1bO${cursorKey[1]}` : bytes
}

/**
 * The form a key takes in this pane, before mode encoding: xterm's native sequence where desktop
 * leaves the key to xterm (kitty negotiated, a Windows host's ConPTY, a non-agent full-screen
 * program), and Orca's readline fallback otherwise.
 */
export function selectTerminalKeyEncoding(
  input: Pick<TerminalLiveAccessoryInput, 'bytes' | 'variants'>,
  modes: TerminalModes | undefined,
  hostPlatform?: NodeJS.Platform
): string {
  const variants = input.variants
  if (!variants) {
    return input.bytes
  }
  if (variants.kitty !== undefined && (modes?.kittyKeyboardFlags ?? 0) > 0) {
    return variants.kitty
  }
  if (variants.windowsHost !== undefined && hostPlatform === 'win32') {
    return variants.windowsHost
  }
  if (variants.altScreen !== undefined && modes?.altScreen === true) {
    return variants.altScreen
  }
  return input.bytes
}

/** Encode accessory key combos for the pane's modes while leaving literal text shortcuts verbatim. */
export function encodeTerminalAccessoryInputForModes(
  input: TerminalLiveAccessoryInput,
  modes: TerminalModes | undefined,
  hostPlatform?: NodeJS.Platform
): TerminalLiveAccessoryInput {
  return input.verbatim
    ? input
    : {
        ...input,
        bytes: encodeTerminalKeyForModes(
          selectTerminalKeyEncoding(input, modes, hostPlatform),
          modes,
          hostPlatform
        )
      }
}
