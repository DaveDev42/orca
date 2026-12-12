// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DICTATION_CONTROL_EVENT } from '../../dictation/dictation-control-events'
import { TerminalPaneDictationButton } from './TerminalPaneDictationButton'

afterEach(cleanup)

function setVoice(enabled: boolean): void {
  const settings = useAppStore.getState().settings
  useAppStore.setState({
    dictationState: 'idle',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the button reads only voice.enabled; the rest of settings is kept as it was.
    settings: {
      ...settings,
      voice: { ...settings?.voice, enabled, dictationMode: 'toggle' }
    } as never
  })
}

function renderButton() {
  const focus = vi.fn()
  const setActivePane = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the button reads only the pane's id and terminal.focus.
  const pane = { id: 7, terminal: { focus } } as unknown as ManagedPane
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the button calls only setActivePane on the manager.
  const managerRef = { current: { setActivePane } as unknown as PaneManager }
  const view = render(
    <TooltipProvider>
      <TerminalPaneDictationButton pane={pane} managerRef={managerRef} />
    </TooltipProvider>
  )
  return { focus, setActivePane, view }
}

it('focuses its own pane, then toggles dictation, so the words are typed at that prompt', () => {
  setVoice(true)
  const actions: string[] = []
  const listen = (event: Event): void => {
    if (event instanceof CustomEvent) {
      actions.push(String(event.detail))
    }
  }
  document.addEventListener(DICTATION_CONTROL_EVENT, listen)
  const { focus, setActivePane } = renderButton()
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Start voice input' }))
  })
  expect(setActivePane).toHaveBeenCalledWith(7, { focus: true })
  expect(focus).toHaveBeenCalledTimes(1)
  expect(actions).toEqual(['toggle'])
  document.removeEventListener(DICTATION_CONTROL_EVENT, listen)
})

it('is not shown while voice is off', () => {
  setVoice(false)
  const { view } = renderButton()
  expect(view.container.querySelector('button')).toBeNull()
})
