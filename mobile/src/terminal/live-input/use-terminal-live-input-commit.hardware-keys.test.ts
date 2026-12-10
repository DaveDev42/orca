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
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    activeHandleRef: { current: 'pane-1' } as RefObject<string | null>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    activeSessionTabTypeRef: { current: 'terminal' } as RefObject<'terminal' | null>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    liveInputRef: { current: null } as RefObject<TextInputInstance | null>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    sendLiveTerminalInputRef: { current: sender } as RefObject<TerminalLiveInputSender>
  }
  let latest: Commit | null = null
  function Harness() {
    latest = useTerminalLiveInputCommit<'terminal'>({
      activeHandle: 'pane-1',
      activeSessionTabType: 'terminal',
      connected: true,
      encodeSpecialKey: (_handle, bytes) => bytes,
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

  // Dave's 1028 report: Backspace emptied the whole field. Backspace now edits the field (the
  // binding passes it), so the field and the terminal both lose exactly one character.
  it('deletes one character for "abc" then Backspace, in the field and the terminal', async () => {
    const { commit, received } = mount()
    type(commit(), 'a', false)
    type(commit(), 'ab', false)
    type(commit(), 'abc', false)
    await settle()
    commit().handleLiveInputKeyPress({ nativeEvent: { key: 'Backspace' } })
    commit().handleLiveInputChange({
      nativeEvent: { text: 'ab', isComposing: false, inputType: 'deleteContentBackward' }
    })
    await settle()
    type(commit(), 'abx', false)
    await settle()
    expect(received.join('')).toBe('abc\x7fx')
  })

  it('sends one DEL for Backspace on an empty field', async () => {
    const { commit, received } = mount()
    commit().handleLiveInputKeyPress({ nativeEvent: { key: 'Backspace' } })
    await settle()
    expect(received).toEqual(['\x7f'])
  })

  it('takes one jamo off a composing syllable and sends nothing until it commits', async () => {
    const { commit, received } = mount()
    type(commit(), '한', false)
    type(commit(), '한ㄱ', true)
    type(commit(), '한그', true)
    type(commit(), '한글', true)
    await settle()
    expect(received.join('')).toBe('한')
    // The input method's Backspace: 글 → 그, still composing.
    commit().handleLiveInputKeyPress({ nativeEvent: { key: 'Backspace' } })
    type(commit(), '한그', true)
    await settle()
    expect(received.join('')).toBe('한')
    commit().handleLiveInputCompositionEnd('한그')
    await settle()
    expect(received.join('')).toBe('한그')
  })

  it('deletes a committed Hangul syllable as one character', async () => {
    const { commit, received } = mount()
    type(commit(), '한', true)
    type(commit(), '한글', false)
    await settle()
    commit().handleLiveInputKeyPress({ nativeEvent: { key: 'Backspace' } })
    commit().handleLiveInputChange({
      nativeEvent: { text: '한', isComposing: false, inputType: 'deleteContentBackward' }
    })
    await settle()
    expect(received.join('')).toBe('한글\x7f')
  })

  it('keeps the field for a forward delete, so the next Backspace still matches', async () => {
    const { commit, received } = mount()
    type(commit(), 'ls', false)
    await settle()
    await act(async () => {
      await commit().handleLiveInputAccessoryBytes({ bytes: '\x1b[3~' })
    })
    commit().handleLiveInputKeyPress({ nativeEvent: { key: 'Backspace' } })
    commit().handleLiveInputChange({
      nativeEvent: { text: 'l', isComposing: false, inputType: 'deleteContentBackward' }
    })
    await settle()
    expect(received.join('')).toBe('ls\x1b[3~\x7f')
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
