import { createElement, type RefObject } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it } from 'vitest'
import type { TextInputInstance } from 'react-native'
import type { TerminalLiveInputSender } from './terminal-live-input-sender'
import { useTerminalLiveInputCommit } from './use-terminal-live-input-commit'

// What the PTY receives, in order, when a hardware key follows text in the live field: a Korean
// word still composing is committed before the key, and text already echoed is never re-sent.

type Commit = ReturnType<typeof useTerminalLiveInputCommit<'terminal'>>

let renderer: ReactTestRenderer | null = null

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
})

function mount(): { commit: () => Commit; received: string[] } {
  const received: string[] = []
  const sender: TerminalLiveInputSender = async (_handle, bytes) => {
    received.push(bytes)
    return true
  }
  const refs = {
    activeHandleRef: { current: 'pane-1' } as RefObject<string | null>,
    activeSessionTabTypeRef: { current: 'terminal' } as RefObject<'terminal' | null>,
    liveInputRef: { current: null } as RefObject<TextInputInstance | null>,
    sendLiveTerminalInputRef: { current: sender } as RefObject<TerminalLiveInputSender>
  }
  let latest: Commit | null = null
  function Harness() {
    latest = useTerminalLiveInputCommit<'terminal'>({
      activeHandle: 'pane-1',
      activeSessionTabType: 'terminal',
      connected: true,
      setLiveInputCapture: () => {},
      ...refs
    })
    return null
  }
  act(() => {
    renderer = create(createElement(Harness))
  })
  return {
    commit: () => {
      if (!latest) {
        throw new Error('not mounted')
      }
      return latest
    },
    received
  }
}

function type(commit: Commit, text: string, isComposing: boolean): void {
  commit.handleLiveInputChange({
    nativeEvent: {
      text,
      isComposing,
      inputType: isComposing ? 'insertCompositionText' : 'insertText'
    }
  })
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('hardware keys after live-field text', () => {
  it.each([
    ['Esc', '\x1b'],
    ['Ctrl+C', '\x03'],
    ['Left', '\x1b[D'],
    ['Up', '\x1b[A']
  ])('commits a composing Hangul word before %s', async (_name, bytes) => {
    const { commit, received } = mount()
    type(commit(), '한', true)
    await settle()
    expect(received.join('')).toBe('')
    await act(async () => {
      await commit().handleLiveInputAccessoryBytes({ bytes, endsFieldSession: true })
    })
    expect(received.join('')).toBe(`한${bytes}`)
  })

  it('commits a composing Hangul word before Return', async () => {
    const { commit, received } = mount()
    type(commit(), 'ls 한', true)
    await settle()
    await act(async () => {
      await commit().handleLiveInputSubmit()
    })
    expect(received.join('')).toBe('ls 한\r')
  })

  it('sends a hardware Backspace as one DEL and starts the field over', async () => {
    const { commit, received } = mount()
    type(commit(), 'ls', false)
    await settle()
    await act(async () => {
      await commit().handleLiveInputAccessoryBytes({ bytes: '\x7f', endsFieldSession: true })
    })
    // The next keystroke lands on an empty field and is not diffed against the echoed "ls".
    type(commit(), 'a', false)
    await settle()
    expect(received.join('')).toBe('ls\x7fa')
  })

  it('keeps vim-style motions in order after echoed text', async () => {
    const { commit, received } = mount()
    type(commit(), 'i', false)
    await settle()
    type(commit(), 'ix', false)
    await settle()
    await act(async () => {
      await commit().handleLiveInputAccessoryBytes({ bytes: '\x1b', endsFieldSession: true })
    })
    type(commit(), 'd', false)
    await settle()
    type(commit(), 'dd', false)
    await settle()
    expect(received.join('')).toBe('ix\x1bdd')
  })
})
