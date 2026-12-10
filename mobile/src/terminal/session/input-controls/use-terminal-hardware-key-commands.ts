import { useEffect, useLayoutEffect } from 'react'
import { hostOs } from '../../../platform/host-os'
import type { MobileSessionGroups } from '../../../session/mobile-session-groups'

type TerminalHardwareKeyCommandScope = Pick<
  MobileSessionGroups,
  | 'tabState'
  | 'terminalState'
  | 'liveInput'
  | 'streams'
  | 'terminalSend'
  | 'terminalInput'
  | 'attachments'
>

/**
 * The Cmd chords desktop's terminal answers itself on a Mac: Cmd+V pastes (bracketed when the
 * program asked), Cmd+K clears, Cmd+A selects all, Cmd+↑/↓ scroll to the top or bottom, and Cmd+C
 * copies a selection. Selecting takes focus from the live field, so Cmd+C is read off the window.
 */
export function useTerminalHardwareKeyCommands(scope: TerminalHardwareKeyCommandScope): void {
  const { activeHandle } = scope.tabState
  const { selectModeActive, terminals } = scope.terminalState
  const { canSend } = scope.liveInput
  const { terminalRefs } = scope.streams
  const { hardwareKeyCommandRef } = scope.terminalSend
  const { handleClearTerminal } = scope.terminalInput
  const { handlePaste } = scope.attachments
  useLayoutEffect(() => {
    hardwareKeyCommandRef.current = (command) => {
      const terminal = activeHandle ? terminalRefs.current.get(activeHandle) : undefined
      if (!activeHandle || !terminal) {
        return false
      }
      switch (command) {
        case 'paste':
          if (!canSend) {
            return false
          }
          void handlePaste()
          return true
        case 'clear': {
          const record = terminals.find((candidate) => candidate.handle === activeHandle)
          if (!record) {
            return false
          }
          void handleClearTerminal(record)
          return true
        }
        case 'selectAll':
          terminal.doSelectAll()
          return true
        case 'scrollToTop':
          terminal.scrollToTop?.()
          return true
        case 'scrollToBottom':
          terminal.scrollToBottom()
          return true
      }
    }
    return () => {
      hardwareKeyCommandRef.current = null
    }
  }, [
    activeHandle,
    canSend,
    handleClearTerminal,
    handlePaste,
    hardwareKeyCommandRef,
    terminalRefs,
    terminals
  ])

  useEffect(() => {
    const target = globalThis.window
    if (!selectModeActive || !activeHandle || !target || hostOs() !== 'ios') {
      return
    }
    const copyOnCommandC = (event: KeyboardEvent): void => {
      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === 'KeyC' &&
        !event.repeat
      ) {
        terminalRefs.current.get(activeHandle)?.copySelection?.()
        event.preventDefault()
        event.stopPropagation()
      }
    }
    target.addEventListener('keydown', copyOnCommandC, true)
    return () => target.removeEventListener('keydown', copyOnCommandC, true)
  }, [activeHandle, selectModeActive, terminalRefs])
}
