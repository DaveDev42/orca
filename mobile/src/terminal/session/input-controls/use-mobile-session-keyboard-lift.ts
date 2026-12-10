import { useContext } from 'react'
import { useKeyboardOcclusion } from '../../../platform/keyboard/keyboard-occlusion'
import { MobileSessionDockOverlapContext } from '../../../session/mobile-session-dock-overlap'
import { hostOs } from '../../../platform/host-os'
import { useHardwareKeyboardAttached } from '../../../platform/keyboard/hardware-keyboard'
import { computeActiveTerminalKeyboardLift } from '../../keyboard/terminal-keyboard-avoidance-lift'
import type { MobileSessionController } from '../../../session/use-mobile-session-controller'

// Read where the layout moves, so a keyboard change re-renders those views and not the whole session.
// Expo edge-to-edge keeps window size on IME open; lift input from keyboard height without resizing the desktop PTY.
export function useMobileSessionKeyboardLift(dockBottomInset: number): number {
  const keyboardHeight = useKeyboardOcclusion()
  // A hardware keyboard leaves only the shortcut bar, which the dock reserves in layout: lifting
  // would slide the terminal's top rows under the session header (vim lost its first lines).
  const hardwareKeyboard = useHardwareKeyboardAttached()
  if (keyboardHeight <= 0 || hardwareKeyboard) {
    return 0
  }
  // Subtract only the space actually reserved below the input dock.
  return hostOs() === 'ios' ? Math.max(0, keyboardHeight - dockBottomInset) : keyboardHeight
}

/** The raw keyboard occlusion, for the dock's hardware-keyboard reserve. */
export function useMobileSessionKeyboardOcclusion(): number {
  return useKeyboardOcclusion()
}

// The content row also lifts the active terminal by what the keyboard hides, and the toast above the dock.
// The phone dock's open keys hide the terminal's bottom the same way, so they count with the keyboard.
export function useMobileSessionContentKeyboardLift(controller: MobileSessionController) {
  const { activeHandle, terminalKeyboardMetrics } = controller
  const keyboardLift =
    useMobileSessionKeyboardLift(controller.dockBottomInset) +
    useContext(MobileSessionDockOverlapContext)
  const activeTerminalKeyboardLift = computeActiveTerminalKeyboardLift({
    keyboardLift,
    metrics: activeHandle ? terminalKeyboardMetrics.get(activeHandle) : undefined,
    terminalFrameHeight:
      (activeHandle
        ? controller.getTerminalPaneViewport?.(activeHandle).terminalFrameRef.current?.height
        : null) ??
      controller.terminalFrameRef.current?.height ??
      0
  })
  return { keyboardLift, activeTerminalKeyboardLift }
}
