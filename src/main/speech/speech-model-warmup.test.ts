import { describe, expect, it, vi } from 'vitest'

const prewarm = vi.fn(async () => {})
vi.mock('./speech-runtime-service', () => ({
  ensureSpeechServiceFactories: async () => {},
  findSpeechSttService: () => null,
  getSpeechSttService: () => ({
    setIdleUnloadDelay: () => {},
    prewarm,
    unloadModelWhenIdle: async () => {}
  })
}))

const { requestSpeechModelPrewarm, startSpeechModelWarmup } = await import('./speech-model-warmup')

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('requestSpeechModelPrewarm', () => {
  it('re-warms the selected model without retrying one that failed to load', async () => {
    requestSpeechModelPrewarm()
    await flush()
    expect(prewarm).not.toHaveBeenCalled()
    startSpeechModelWarmup({
      getSettings: () =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the warmup reads only voice.enabled, sttModel, dictationLanguage and speechGpu.
        ({ voice: { enabled: true, sttModel: 'model-a', dictationLanguage: 'en' } }) as never
    })
    await flush()
    expect(prewarm).toHaveBeenLastCalledWith('model-a', 'en', true)
    requestSpeechModelPrewarm()
    await flush()
    expect(prewarm).toHaveBeenCalledTimes(2)
    expect(prewarm).toHaveBeenLastCalledWith('model-a', 'en', false)
  })
})
