import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { currentSoftKeyboardHeight } from '../../platform/keyboard/keyboard-occlusion'
import {
  isHardwareKeyboardAttached,
  useHardwareKeyboardAttached
} from '../../platform/keyboard/hardware-keyboard'
import { useTerminalTabKeyCommands } from '../../hardware-keyboard/use-terminal-tab-key-commands'
import { installTerminalStrayKeyRedirect } from './terminal-stray-key-redirect'
import {
  clearTerminalLiveInputFocusTimer,
  focusTerminalLiveInputTarget,
  scheduleTerminalLiveInputFocus,
  type TerminalLiveInputFocusTarget,
  type TerminalLiveInputFocusTimerRef
} from './terminal-live-input'
import { traceTerminalTapFocus } from '../../platform/keyboard/keyboard-focus-trace'

type TerminalLiveInputFocusContext = {
  readonly canSend: boolean
  readonly reopenFocusedInputWhenKeyboardHidden: boolean
}

type UseTerminalLiveInputFocusOptions<T extends TerminalLiveInputFocusTarget> =
  TerminalLiveInputFocusContext & {
    readonly activeHandleRef: RefObject<string | null>
    readonly inputRef: RefObject<T | null>
    readonly lifecycleIdentity: object | null
    readonly lifecycleKey: string
    readonly timerRef: TerminalLiveInputFocusTimerRef
  }

type TerminalLiveInputFocusHandlers = {
  readonly focusLiveInput: () => void
  readonly handleTerminalTap: (handle: string) => void
  readonly resetLiveInputFocus: () => void
}

export function useTerminalLiveInputFocus<T extends TerminalLiveInputFocusTarget>({
  activeHandleRef,
  canSend,
  inputRef,
  lifecycleIdentity,
  lifecycleKey,
  reopenFocusedInputWhenKeyboardHidden,
  timerRef
}: UseTerminalLiveInputFocusOptions<T>): TerminalLiveInputFocusHandlers {
  const contextRef = useRef<TerminalLiveInputFocusContext>({
    canSend,
    reopenFocusedInputWhenKeyboardHidden
  })
  useLayoutEffect(() => {
    contextRef.current = { canSend, reopenFocusedInputWhenKeyboardHidden }
  }, [canSend, reopenFocusedInputWhenKeyboardHidden])

  const resetLiveInputFocus = useCallback(() => {
    clearTerminalLiveInputFocusTimer(timerRef)
    inputRef.current?.blur()
  }, [inputRef, timerRef])

  // Retained Expo routes must not carry focus work across navigation or reconnect scopes.
  useLayoutEffect(() => resetLiveInputFocus, [lifecycleIdentity, lifecycleKey, resetLiveInputFocus])

  // Focus directly on the Android blur-then-refocus retry so a lingering isFocused() never loops blur().
  const focusLiveInputDirectly = useCallback(() => {
    if (!contextRef.current.canSend) {
      return
    }
    inputRef.current?.focus()
  }, [inputRef])

  const focusLiveInput = useCallback(() => {
    const context = contextRef.current
    // Fork (keyboard-trace): whether a focus request reached a field, for the hardware-keyboard trace.
    traceTerminalTapFocus({
      stage: 'focus-call',
      canSend: context.canSend,
      hasInput: inputRef.current !== null
    })
    if (!context.canSend) {
      return
    }
    focusTerminalLiveInputTarget(inputRef.current, {
      keyboardHeight: currentSoftKeyboardHeight(),
      reopenFocusedInputWhenKeyboardHidden: context.reopenFocusedInputWhenKeyboardHidden,
      refocus: () => scheduleTerminalLiveInputFocus(timerRef, focusLiveInputDirectly)
    })
    // Fork (keyboard-trace): where focus ended up and whether the page holds key input.
    traceTerminalTapFocus({ stage: 'focus-result' })
  }, [focusLiveInputDirectly, inputRef, timerRef])

  const handleTerminalTap = useCallback(
    (handle: string) => {
      const context = contextRef.current
      traceTerminalTapFocus({
        stage: 'tap',
        activeHandle: handle === activeHandleRef.current,
        canSend: context.canSend
      })
      if (handle !== activeHandleRef.current || !context.canSend) {
        return
      }
      // Fork (hardware-keyboard): with a hardware keyboard nothing on screen is tapped to type, so
      // the field takes focus inside the tap too. iPadOS WebKit hands key input to a focused field
      // only for focus that comes from a user interaction or while the web view already has it; a
      // focus from the timer alone leaves the field focused with no keys arriving.
      if (isHardwareKeyboardAttached() && typeof document !== 'undefined') {
        focusLiveInput()
      }
      // WKWebView still owns first responder during its touchend notification.
      scheduleTerminalLiveInputFocus(timerRef, () => {
        if (activeHandleRef.current === handle) {
          focusLiveInput()
        }
      })
    },
    [activeHandleRef, focusLiveInput, timerRef]
  )

  // Fork (hardware-keyboard): keys that reach the page while focus sits off the field go to it.
  useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined
    }
    return installTerminalStrayKeyRedirect(document, {
      field: () => {
        const node: unknown = inputRef.current
        return typeof HTMLElement !== 'undefined' && node instanceof HTMLElement ? node : null
      },
      active: () => contextRef.current.canSend && activeHandleRef.current !== null
    })
  }, [activeHandleRef, inputRef])

  // Fork (hardware-keyboard): Tab and Shift+Tab come back from the shell as claimed chords (iPadOS
  // keeps Tab from the page); they go through the field's own key handling as if typed there.
  const hardwareKeyboard = useHardwareKeyboardAttached()
  const sendTab = useCallback(
    (shift: boolean) => {
      const node: unknown = inputRef.current
      if (typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
        return
      }
      if (document.activeElement !== node) {
        node.focus()
      }
      node.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          code: 'Tab',
          shiftKey: shift,
          bubbles: true,
          cancelable: true
        })
      )
    },
    [inputRef]
  )
  useTerminalTabKeyCommands(hardwareKeyboard && canSend, sendTab)

  return { focusLiveInput, handleTerminalTap, resetLiveInputFocus }
}
