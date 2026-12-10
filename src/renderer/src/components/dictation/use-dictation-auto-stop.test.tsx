// @vitest-environment happy-dom

import type { RefObject } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DictationSession } from './dictation-session-machine'
import {
  createDictationKeptRecording,
  type DictationKeptRecording
} from './dictation-kept-recording'
import { createDictationTranscriptDelivery } from './dictation-transcript-delivery'
import { useDictationQueuedSend } from './use-dictation-queued-send'
import {
  registerDictationTerminalTarget,
  type DictationInsertionTarget
} from './dictation-insertion-target'
import { registerDictationAutoSend, useDictationAutoSendTarget } from './dictation-auto-send'
import { useDictationAutoStop } from './use-dictation-auto-stop'
import type { VoiceSettings } from '../../../../shared/speech/speech-types'

afterEach(cleanup)

const OFF = { autoSend: false, terminalEnter: false }

function setup(target: DictationInsertionTarget) {
  const sessionRef: RefObject<DictationSession> = {
    current: { phase: 'listening', run: 1, sessionId: 'session', heardFinalText: false }
  }
  const deliver = createDictationTranscriptDelivery()
  const keptRef: RefObject<DictationKeptRecording | null> = {
    current: createDictationKeptRecording(target, deliver, {})
  }
  const { result } = renderHook(() => useDictationQueuedSend(sessionRef, keptRef))
  return { result, deliver, target }
}

function terminalTarget() {
  const insert = vi.fn(async () => true)
  const pressEnter = vi.fn(async () => {})
  const unregister = registerDictationTerminalTarget('tab-1', { insert, pressEnter })
  const target: DictationInsertionTarget = {
    kind: 'terminal',
    tabId: 'tab-1',
    paneId: 1,
    pane: document.createElement('div')
  }
  return { target, insert, pressEnter, unregister }
}

describe('a pause-ended dictation into a terminal', () => {
  it('never presses Enter while the terminal switch is off, even with sending on', async () => {
    const terminal = terminalTarget()
    const { result, deliver, target } = setup(terminal.target)
    expect(result.current.queueAfterQuiet(OFF)).toBe(false)
    expect(result.current.queueAfterQuiet({ autoSend: true, terminalEnter: false })).toBe(false)
    deliver('ls -la', target)
    await act(() => result.current.release(1, true))
    expect(terminal.insert).toHaveBeenCalledTimes(1)
    expect(terminal.pressEnter).not.toHaveBeenCalled()
    terminal.unregister()
  })

  it('presses Enter once the words land when its switch is on', async () => {
    const terminal = terminalTarget()
    const { result, deliver, target } = setup(terminal.target)
    let queued = false
    act(() => {
      queued = result.current.queueAfterQuiet({ autoSend: false, terminalEnter: true })
    })
    expect(queued).toBe(true)
    deliver('git status', target)
    await act(() => result.current.release(1, true))
    expect(terminal.pressEnter).toHaveBeenCalledTimes(1)
    terminal.unregister()
  })

  it('presses nothing when no words landed', async () => {
    const terminal = terminalTarget()
    const { result } = setup(terminal.target)
    act(() => {
      result.current.queueAfterQuiet({ autoSend: false, terminalEnter: true })
    })
    await act(() => result.current.release(1, true))
    expect(terminal.pressEnter).not.toHaveBeenCalled()
    terminal.unregister()
  })
})

describe('a pause-ended dictation into a composer or comment box', () => {
  it('sends with the send switch on and not with it off', async () => {
    const root = document.createElement('div')
    const sent = vi.fn()
    const unregister = registerDictationAutoSend(root, sent)
    const target: DictationInsertionTarget = { kind: 'composer', root, insert: () => true }

    const off = setup(target)
    expect(off.result.current.queueAfterQuiet(OFF)).toBe(false)

    const on = setup(target)
    act(() => {
      expect(on.result.current.queueAfterQuiet({ autoSend: true, terminalEnter: false })).toBe(true)
    })
    on.deliver('Ship it.', target)
    await act(() => on.result.current.release(1, true))
    expect(sent).toHaveBeenCalledTimes(1)
    unregister()
  })

  it('finds the box around a text field and sends after the draft renders', async () => {
    const sent = vi.fn()
    const rootRef: RefObject<HTMLDivElement | null> = { current: null }
    function Box(): React.JSX.Element {
      useDictationAutoSendTarget(rootRef, sent)
      return (
        <div ref={rootRef}>
          <textarea />
        </div>
      )
    }
    const { container } = render(<Box />)
    const element = container.querySelector('textarea')!
    const target: DictationInsertionTarget = { kind: 'text', element }
    const { result, deliver } = setup(target)
    act(() => {
      result.current.queueAfterQuiet({ autoSend: true, terminalEnter: false })
    })
    deliver('Looks good.', { kind: 'composer', root: rootRef.current!, insert: () => true })
    await act(() => result.current.release(1, true))
    expect(sent).toHaveBeenCalledTimes(1)
  })
})

describe('useDictationAutoStop', () => {
  function watch(
    voice: Partial<VoiceSettings>,
    holding = false
  ): { fire: () => void; onQuiet: ReturnType<typeof vi.fn>; windows: number[] } {
    const listeners: (() => void)[] = []
    const windows: number[] = []
    const onQuiet = vi.fn()
    const onSpeechEnd = (listener: () => void, silenceMs?: number): (() => void) => {
      listeners.push(listener)
      windows.push(silenceMs ?? -1)
      return () => listeners.splice(listeners.indexOf(listener), 1)
    }
    // The hook reads only dictationMode and the desktop auto-stop keys.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every key the hook reads is optional or set by the caller.
    const settings = voice as VoiceSettings
    renderHook(() => useDictationAutoStop(true, settings, onSpeechEnd, () => holding, onQuiet))
    return { fire: () => listeners.forEach((listener) => listener()), onQuiet, windows }
  }
  const base: Partial<VoiceSettings> = { dictationMode: 'toggle' }

  it('stops a tap-started dictation after its window, 1.6 s by default', () => {
    const quiet = watch(base)
    expect(quiet.windows).toEqual([1600])
    quiet.fire()
    expect(quiet.onQuiet).toHaveBeenCalledTimes(1)
  })

  it('never cuts off a held key or Hold mode, and stays off when switched off', () => {
    const held = watch(base, true)
    held.fire()
    expect(held.onQuiet).not.toHaveBeenCalled()
    const hold = watch({ ...base, dictationMode: 'hold' })
    expect(hold.windows).toEqual([])
    const off = watch({ ...base, desktopAutoStop: false })
    expect(off.windows).toEqual([])
  })
})
