import { useMemo, type RefObject } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import { FieldDictationMic } from '../../native-chat/composer/controls/FieldDictationMic'

/**
 * Dictate into this terminal pane from its header: the pane takes focus first, so the words are typed at its
 * prompt without Enter (a pause presses Enter only with Voice settings' terminal switch).
 */
export function TerminalPaneDictationButton({
  pane,
  managerRef
}: {
  pane: ManagedPane
  managerRef: RefObject<PaneManager | null>
}): React.JSX.Element | null {
  const voiceEnabled = useAppStoreKey('settings', (settings) => settings?.voice?.enabled === true)
  const dictationIdle = useAppStoreKey('dictationState', (state) => state === 'idle')
  const focusTarget = useMemo(
    () => ({
      current: {
        focus: () => {
          managerRef.current?.setActivePane(pane.id, { focus: true })
          pane.terminal.focus()
        }
      }
    }),
    [managerRef, pane]
  )
  // A failed recording's retry stays reachable from the pill even after voice is turned off.
  if (!voiceEnabled && dictationIdle) {
    return null
  }
  return <FieldDictationMic inputRef={focusTarget} placement="pane-title" />
}
