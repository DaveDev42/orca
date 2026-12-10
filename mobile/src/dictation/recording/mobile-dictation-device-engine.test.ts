import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BridgeSpeechRead } from '../../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import type { OnDeviceSpeech } from '../../platform/speech/on-device-speech-contract'
import {
  MOBILE_DICTATION_HOST_ROUTE_TTL_MS,
  chooseMobileDictationRoute,
  peekMobileDictationHostRoute,
  PUSHED_SPEECH_FALLBACK_READ_MS,
  readOnDeviceSpeech
} from './mobile-dictation-device-engine'

function speechWith(status: { preference: string; status: string }): OnDeviceSpeech {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub implements only the methods under test
  return {
    status: vi.fn(async () => status),
    start: vi.fn(),
    read: vi.fn(),
    finish: vi.fn(),
    cancel: vi.fn()
  } as unknown as OnDeviceSpeech
}

describe('peekMobileDictationHostRoute', () => {
  it('answers host at once without a recognizer', () => {
    expect(peekMobileDictationHostRoute(null)).toEqual({ kind: 'host' })
  })

  it('remembers a computer answer so the next start does not wait on the status', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    try {
      const speech = speechWith({ preference: 'computer', status: 'ready' })
      expect(peekMobileDictationHostRoute(speech)).toBeNull()
      await chooseMobileDictationRoute(speech)
      expect(peekMobileDictationHostRoute(speech)).toEqual({ kind: 'host' })
      expect(
        peekMobileDictationHostRoute(speech, 1_000_000 + MOBILE_DICTATION_HOST_ROUTE_TTL_MS + 1)
      ).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never remembers a phone route, and a later phone answer forgets the computer', async () => {
    const speech = speechWith({ preference: 'automatic', status: 'ready' })
    await chooseMobileDictationRoute(speech)
    expect(peekMobileDictationHostRoute(speech)).toBeNull()

    const switching = speechWith({ preference: 'computer', status: 'ready' })
    await chooseMobileDictationRoute(switching)
    expect(peekMobileDictationHostRoute(switching)).toEqual({ kind: 'host' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial status is enough for the route choice
    vi.mocked(switching.status).mockResolvedValueOnce({
      preference: 'automatic',
      status: 'ready'
    } as never)
    await chooseMobileDictationRoute(switching)
    expect(peekMobileDictationHostRoute(switching)).toBeNull()
  })

  it('does not trust another recognizer instance', async () => {
    await chooseMobileDictationRoute(speechWith({ preference: 'computer', status: 'ready' }))
    expect(
      peekMobileDictationHostRoute(speechWith({ preference: 'computer', status: 'ready' }))
    ).toBeNull()
  })
})

describe('readOnDeviceSpeech', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function pushingSpeech(reads: BridgeSpeechRead[]) {
    let listener: ((read: BridgeSpeechRead) => void) | null = null
    const read = vi.fn(
      async () => reads.shift() ?? { revision: 0, committed: '', tentative: '', failure: null }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub implements only the methods under test
    const speech = {
      read,
      subscribe: (onRead: (read: BridgeSpeechRead) => void) => {
        listener = onRead
        return () => {
          listener = null
        }
      }
    } as unknown as OnDeviceSpeech
    return {
      speech,
      read,
      push: (value: BridgeSpeechRead) => listener?.(value),
      live: () => listener !== null
    }
  }

  it('takes pushed text at once and reads only as a slow safety net', async () => {
    vi.useFakeTimers()
    const { speech, read, push, live } = pushingSpeech([
      { revision: 1, committed: 'old', tentative: '', failure: null }
    ])
    const texts: string[] = []
    const stop = readOnDeviceSpeech(speech, (text) => texts.push(text), vi.fn(), { pushed: true })
    push({ revision: 2, committed: '안녕', tentative: '하세요', failure: null })
    expect(texts).toEqual(['안녕 하세요'])
    await vi.advanceTimersByTimeAsync(150)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(PUSHED_SPEECH_FALLBACK_READ_MS)
    expect(read).toHaveBeenCalledTimes(1)
    // The read's older revision changes nothing.
    expect(texts).toEqual(['안녕 하세요'])
    stop()
    expect(live()).toBe(false)
  })

  it('polls at the drain pace without push, even when it could subscribe', async () => {
    vi.useFakeTimers()
    const { speech, read, live } = pushingSpeech([
      { revision: 1, committed: 'a', tentative: '', failure: null }
    ])
    const texts: string[] = []
    const stop = readOnDeviceSpeech(speech, (text) => texts.push(text), vi.fn(), { pushed: false })
    expect(live()).toBe(false)
    await vi.advanceTimersByTimeAsync(150)
    expect(read).toHaveBeenCalledTimes(1)
    expect(texts).toEqual(['a'])
    stop()
  })

  it('reports a pushed failure once and stops', () => {
    const { speech, push, live } = pushingSpeech([])
    const onFailure = vi.fn()
    readOnDeviceSpeech(speech, vi.fn(), onFailure, { pushed: true })
    push({ revision: 1, committed: '', tentative: '', failure: 'busy' })
    push({ revision: 2, committed: '', tentative: '', failure: 'failed' })
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledWith('busy')
    expect(live()).toBe(false)
  })
})
