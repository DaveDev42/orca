import type { MobileSessionGroups } from '../../../session/mobile-session-groups'
import { useContext, type RefObject } from 'react'
import type { HostInstance } from 'react-native'
import { useOwnKeyboardOcclusion } from '../../../platform/keyboard/own-keyboard'
import { MobileSessionColumnContext } from '../../../session/mobile-session-column'
import { MobileSessionDockOverlapContext } from '../../../session/mobile-session-dock-overlap'
import { hostOs } from '../../../platform/host-os'
import { useHardwareKeyboardAttached } from '../../../platform/keyboard/hardware-keyboard'
import { computeActiveTerminalKeyboardLift } from '../../keyboard/terminal-keyboard-avoidance-lift'
import { hardwareKeyboardBarReserve } from '../../../session/MobileSessionHardwareKeyboardChrome'

// Read where the layout moves, so a keyboard change re-renders those views and not the whole session.
// Expo edge-to-edge keeps window size on IME open; lift input from keyboard height without resizing the desktop PTY.
// `column` holds the fields it lifts for: a keyboard typing in a sheet or a panel beside it leaves it be.
export function useMobileSessionKeyboardLift(
  dockBottomInset: number,
  column?: RefObject<HostInstance | null>,
  ridesInside = false
): number {
  const keyboardHeight = useOwnKeyboardOcclusion(column, ridesInside)
  // A hardware keyboard leaves only the shortcut bar, which the dock reserves in layout: lifting
  // would slide the terminal's top rows under the session header (vim lost its first lines).
  const hardwareKeyboard = useHardwareKeyboardAttached()
  return hardwareKeyboard ? 0 : keyboardLiftFor(keyboardHeight, dockBottomInset)
}

function keyboardLiftFor(keyboardHeight: number, dockBottomInset: number): number {
  if (keyboardHeight <= 0) {
    return 0
  }
  // Subtract only the space actually reserved below the input dock.
  return hostOs() === 'ios' ? Math.max(0, keyboardHeight - dockBottomInset) : keyboardHeight
}

export type MobileSessionContentKeyboardLiftController = Pick<
  MobileSessionGroups,
  'tabState' | 'terminalState' | 'presentation'
>

/**
 * The lift for a surface with its own input and no terminal dock under it (native chat, a
 * markdown or browser tab). Under a hardware keyboard nothing reserves the shortcut bar's room
 * for them, so they rise by the bar (capped as the dock's reserve is) instead of sitting under it.
 */
export function surfaceKeyboardLift(
  keyboardLift: number,
  hardwareKeyboard: boolean,
  occlusion: number,
  dockBottomInset: number
): number {
  return hardwareKeyboard
    ? keyboardLiftFor(hardwareKeyboardBarReserve(occlusion), dockBottomInset)
    : keyboardLift
}

/** The raw occlusion over the session's column, for the dock's hardware-keyboard reserve. */
export function useMobileSessionKeyboardOcclusion(): number {
  return useOwnKeyboardOcclusion(useContext(MobileSessionColumnContext))
}

// The content row also lifts the active terminal by what the keyboard hides, and the toast above the dock.
// The phone dock's open keys hide the terminal's bottom the same way, so they count with the keyboard.
export function useMobileSessionContentKeyboardLift(
  { tabState, terminalState, presentation }: MobileSessionContentKeyboardLiftController,
  /** Changes with the keyboard where the header makes room for it. */
  terminalFrameHeight: number
) {
  const { activeHandle } = tabState
  const { terminalKeyboardMetrics } = terminalState
  const { dockBottomInset } = presentation
  const column = useContext(MobileSessionColumnContext)
  const keyboard = useMobileSessionKeyboardLift(dockBottomInset, column)
  const keyboardLift = keyboard + useContext(MobileSessionDockOverlapContext)
  const surfaceLift = surfaceKeyboardLift(
    keyboardLift,
    useHardwareKeyboardAttached(),
    useOwnKeyboardOcclusion(column),
    dockBottomInset
  )
  const activeTerminalKeyboardLift = computeActiveTerminalKeyboardLift({
    keyboardLift,
    metrics: activeHandle ? terminalKeyboardMetrics.get(activeHandle) : undefined,
    terminalFrameHeight
  })
  return { keyboard, keyboardLift, activeTerminalKeyboardLift, surfaceKeyboardLift: surfaceLift }
}
