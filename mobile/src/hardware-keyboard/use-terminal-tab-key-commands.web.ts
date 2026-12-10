import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { usePageBridgeClientIfPresent } from '../transport/connection/client-context.web'
import type { BridgeKeyCommands } from '../mobile-web-shell/bridge/native-capabilities/bridge-key-commands'

const TAB_ID = 'terminal.tab'
const BACKTAB_ID = 'terminal.backTab'
const TAB_COMMANDS: BridgeKeyCommands = [
  { id: TAB_ID, input: 'tab', modifiers: [], title: 'Tab' },
  { id: BACKTAB_ID, input: 'tab', modifiers: ['shift'], title: 'Shift-Tab' }
]

/**
 * Fork (hardware-keyboard): Tab and Shift+Tab for the terminal, claimed as shell chords while it
 * takes hardware-keyboard input. iPadOS's keyboard focus system takes Tab before WebKit delivers
 * it to the page, so the terminal's field never sees the key; the shell registers the claim as a
 * UIKeyCommand with priority over system behavior and forwards each press here. A shell without
 * the plain-Tab grant gets only Shift+Tab (the claim filter drops plain Tab for it).
 */
export function useTerminalTabKeyCommands(active: boolean, onTab: (shift: boolean) => void): void {
  const client = usePageBridgeClientIfPresent()
  const [focused, setFocused] = useState(false)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  const onTabRef = useRef(onTab)
  useLayoutEffect(() => {
    onTabRef.current = onTab
  }, [onTab])
  const claimed = active && focused
  useLayoutEffect(() => {
    if (client === null || !claimed) {
      return undefined
    }
    const claim = client.claimKeyCommands(TAB_COMMANDS, (id) => {
      onTabRef.current(id === BACKTAB_ID)
    })
    return () => claim()
  }, [client, claimed])
}
