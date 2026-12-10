import type { MobileSessionGroups } from '../../../session/mobile-session-groups'
import { useContext } from 'react'
import { useKeyboardOcclusion } from '../../../platform/keyboard/keyboard-occlusion'
import { MobileSessionDockOverlapContext } from '../../../session/mobile-session-dock-overlap'
import { hostOs } from '../../../platform/host-os'
import { useHardwareKeyboardAttached } from '../../../platform/keyboard/hardware-keyboard'
import { computeActiveTerminalKeyboardLift } from '../../keyboard/terminal-keyboard-avoidance-lift'
import { hardwareKeyboardBarReserve } from '../../../session/MobileSessionHardwareKeyboardChrome'

// Read where the layout moves, so a keyboard change re-renders those views and not the whole session.
// Expo edge-to-edge keeps window size on IME open; lift input from keyboard height without resizing the desktop PTY.
export function useMobileSessionKeyboardLift(dockBottomInset: number): number {
  const keyboardHeight = useKeyboardOcclusion()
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
  'tabState' | 'terminalState' | 'panes' | 'presentation'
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

/** The raw keyboard occlusion, for the dock's hardware-keyboard reserve. */
export function useMobileSessionKeyboardOcclusion(): number {
  return useKeyboardOcclusion()
}

// The content row also lifts the active terminal by what the keyboard hides, and the toast above the dock.
// The phone dock's open keys hide the terminal's bottom the same way, so they count with the keyboard.
export function useMobileSessionContentKeyboardLift(
  controller: MobileSessionContentKeyboardLiftController
) {
  const { panes } = controller
  const { activeHandle } = controller.tabState
  const { terminalKeyboardMetrics } = controller.terminalState
  const { dockBottomInset } = controller.presentation
  const dockOverlap = useContext(MobileSessionDockOverlapContext)
  const keyboardLift = useMobileSessionKeyboardLift(dockBottomInset) + dockOverlap
  const hardwareKeyboard = useHardwareKeyboardAttached()
  const occlusion = useKeyboardOcclusion()
  const surfaceLift = surfaceKeyboardLift(
    keyboardLift,
    hardwareKeyboard,
    occlusion,
    dockBottomInset
  )
  const activeTerminalKeyboardLift = computeActiveTerminalKeyboardLift({
    keyboardLift,
    metrics: activeHandle ? terminalKeyboardMetrics.get(activeHandle) : undefined,
    terminalFrameHeight:
      (activeHandle
        ? panes.getTerminalPaneViewport?.(activeHandle).terminalFrameRef.current?.height
        : null) ??
      panes.terminalFrameRef.current?.height ??
      0
  })
  return { keyboardLift, activeTerminalKeyboardLift, surfaceKeyboardLift: surfaceLift }
}
