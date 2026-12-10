/** Native screens get no hardware-keyboard chords; only the page, inside the web shell, claims them. */
export function useTerminalTabKeyCommands(
  _active: boolean,
  _onTab: (shift: boolean) => void
): void {}
