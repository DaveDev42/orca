/**
 * Fork (hardware-keyboard): whether a terminal tap that went to the program as a mouse click should
 * also give the terminal's input field keyboard focus.
 *
 * A TUI that tracks the mouse (Claude Code does) gets each tap as a click, and upstream then leaves
 * the input field alone so the soft keyboard stays closed. With a hardware keyboard the fork hides
 * the input bar, so that tap is the only way to reach the field: without focus, keys typed after it
 * go nowhere (iPad simulator, 1.4.320-dave.3: tap on the terminal, type, no key reached the page).
 * With a hardware keyboard nothing opens on screen, so the click and the focus can both happen.
 */
export function focusesTerminalAfterClick(
  input: { readonly click?: boolean } | undefined,
  hardwareKeyboardAttached: boolean
): boolean {
  return input?.click === true && hardwareKeyboardAttached
}
