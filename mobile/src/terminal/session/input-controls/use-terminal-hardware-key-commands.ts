import { useEffect, useLayoutEffect, type RefObject } from 'react'
import { hostOs } from '../../../platform/host-os'
import type { TerminalHardwareKeyCommand } from '../../key-input/terminal-hardware-key-chord'
import type { TerminalWebViewHandle } from '../../webview/terminal-webview-contract'
import type { TerminalRecord } from '../inventory/mobile-terminal-records'

type TerminalHardwareKeyCommandScope = {
  readonly activeHandle: string | null
  readonly canSend: boolean
  readonly selectModeActive: boolean
  readonly terminals: readonly TerminalRecord[]
  readonly terminalRefs: RefObject<Map<string, TerminalWebViewHandle>>
  readonly hardwareKeyCommandRef: RefObject<
    ((command: TerminalHardwareKeyCommand) => boolean) | null
  >
  readonly handlePaste: () => Promise<void>
  readonly handleClearTerminal: (target: TerminalRecord) => Promise<void>
}

/**
 * The Cmd chords desktop's terminal answers itself on a Mac: Cmd+V pastes (bracketed when the
 * program asked), Cmd+K clears, Cmd+A selects all, Cmd+↑/↓ scroll to the top or bottom, and Cmd+C
 * copies a selection. Selecting takes focus from the live field, so Cmd+C is read off the window.
 */
export function useTerminalHardwareKeyCommands(scope: TerminalHardwareKeyCommandScope): void {
  const {
    activeHandle,
    canSend,
    selectModeActive,
    terminals,
    terminalRefs,
    hardwareKeyCommandRef,
    handlePaste,
    handleClearTerminal
  } = scope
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
        default:
          command satisfies never
          return false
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
