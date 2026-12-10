// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { RefObject } from 'react'
import type { DictationState, VoiceSettings } from '../../../../shared/speech/speech-types'
import type { DictationSession } from './dictation-session-machine'
import { dictationTimingLine } from '../../../../shared/speech/dictation/dictation-timing-trace-line'
import { useDictationTimingTrace } from './use-dictation-timing-trace'

it('traces one dictation from start to landed, with a pause stop, as schema lines', () => {
  const send = vi.fn()
  const sessionRef: RefObject<DictationSession> = {
    current: { phase: 'starting', run: 4, sessionId: '4', heardFinalText: false }
  }
  let fireQuiet = (): void => {}
  const onSpeechEnd = (listener: () => void): (() => void) => {
    fireQuiet = listener
    return () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the trace reads only sttModel and the auto-stop keys, all optional here.
  const voice = { sttModel: 'model-a', dictationMode: 'toggle' } as VoiceSettings
  const initialProps: { phase: DictationState; live: boolean } = { phase: 'idle', live: false }
  const { rerender } = renderHook(
    ({ phase, live }: { phase: DictationState; live: boolean }) =>
      useDictationTimingTrace(phase, live, sessionRef, voice, onSpeechEnd, send),
    { initialProps }
  )
  rerender({ phase: 'starting', live: false })
  rerender({ phase: 'starting', live: true })
  rerender({ phase: 'listening', live: true })
  act(() => {
    useAppStore.setState({ liveText: { ...useAppStore.getState().liveText, committed: 'hi' } })
  })
  fireQuiet()
  rerender({ phase: 'stopping', live: true })
  rerender({ phase: 'idle', live: true })

  const events = send.mock.calls.map(([event]) => event)
  expect(events).toEqual([
    'desktop-start',
    'desktop-mic-open',
    'desktop-ready',
    'desktop-first-text',
    'desktop-stop',
    'desktop-landed'
  ])
  const ids = new Set(send.mock.calls.map(([, fields]) => fields.u))
  expect(ids.size).toBe(1)
  expect(send.mock.calls[4][1].by).toBe('quiet')
  for (const [event, fields] of send.mock.calls) {
    const line = JSON.parse(dictationTimingLine(event, fields)!)
    expect(line.e).toBe(event)
    expect(line.u).toBe(fields.u)
  }
})
