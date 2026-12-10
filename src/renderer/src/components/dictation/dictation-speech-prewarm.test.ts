// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { prewarmDictationOnFocus, resetDictationPrewarmClock } from './dictation-speech-prewarm'

afterEach(resetDictationPrewarmClock)

function setVoice(voice: { enabled: boolean; sttModel?: string }): void {
  const settings = useAppStore.getState().settings
  useAppStore.setState({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the prewarm reads only voice.enabled and sttModel; the rest of settings is kept.
    settings: { ...settings, voice: { ...settings?.voice, ...voice } } as never
  })
}

it('asks for a prewarm on focus at most twice a minute, and only with dictation on', () => {
  const prewarm = vi.fn(async () => {})
  Object.assign(window, { api: { speech: { prewarm } } })
  setVoice({ enabled: false, sttModel: 'model-a' })
  expect(prewarmDictationOnFocus(1000)).toBe(false)
  setVoice({ enabled: true, sttModel: 'model-a' })
  expect(prewarmDictationOnFocus(1000)).toBe(true)
  expect(prewarmDictationOnFocus(20_000)).toBe(false)
  expect(prewarmDictationOnFocus(31_001)).toBe(true)
  expect(prewarm).toHaveBeenCalledTimes(2)
  Reflect.deleteProperty(window, 'api')
})
