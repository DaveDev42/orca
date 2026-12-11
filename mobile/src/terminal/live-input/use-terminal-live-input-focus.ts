import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { currentSoftKeyboardHeight } from '../../platform/keyboard/keyboard-occlusion'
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
      // WKWebView still owns first responder during its touchend notification.
      scheduleTerminalLiveInputFocus(timerRef, () => {
        if (activeHandleRef.current === handle) {
          focusLiveInput()
        }
      })
    },
    [activeHandleRef, focusLiveInput, timerRef]
  )

  return { focusLiveInput, handleTerminalTap, resetLiveInputFocus }
}
