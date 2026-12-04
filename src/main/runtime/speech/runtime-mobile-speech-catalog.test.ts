import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultVoiceSettings } from '../../../shared/orca-profiles/constants'
import type { VoiceSettings } from '../../../shared/speech/speech-types'
import { partialRuntimeStore } from '../construction/test-context/runtime-store-partial-fixture'
import { RuntimeMobileSpeechCatalog } from './runtime-mobile-speech-catalog'

vi.mock('../../speech/speech-runtime-service', () => ({
  getSpeechModelManager: () => ({ getModelStates: async () => [] })
}))
vi.mock('../../speech/stt-worker-paths', () => ({ hasLocalSpeechRecognizer: () => true }))

async function recommendedIds(
  voice: Partial<VoiceSettings>,
  locale: string | undefined
): Promise<string[]> {
  const store = partialRuntimeStore({
    getSettings: () => ({ voice: { ...getDefaultVoiceSettings(), speechGpu: 'off', ...voice } })
  })
  const setup = await new RuntimeMobileSpeechCatalog(() => store).list({ locale })
  return setup.models.filter((model) => model.recommended).map((model) => model.id)
}

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const hostArch = Object.getOwnPropertyDescriptor(process, 'arch')

describe('RuntimeMobileSpeechCatalog recommended model', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', hostPlatform!)
    Object.defineProperty(process, 'arch', hostArch!)
  })

  it('follows the phone language unless the host sets a dictation language', async () => {
    expect(await recommendedIds({}, 'ko-KR')).toEqual(['sense-voice-zh-en-ja-ko-yue'])
    expect(await recommendedIds({ dictationLanguage: 'de' }, 'ko-KR')).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
  })

  it('keeps the catalog default when it hears the language or the phone sends none', async () => {
    // Apple silicon with the GPU on, where a from-scratch pick would move English off the default.
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    Object.defineProperty(process, 'arch', { value: 'arm64' })
    expect(await recommendedIds({ speechGpu: 'auto' }, 'en-US')).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
    expect(await recommendedIds({ speechGpu: 'auto' }, undefined)).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
    expect(await recommendedIds({ speechGpu: 'auto' }, 'ko-KR')).toEqual(['whisper-large-v3-turbo'])
  })
})

describe('RuntimeMobileSpeechCatalog phone auto-stop window', () => {
  it('tells the phone the saved quiet window, held to its range, and 1600 ms when none is saved', async () => {
    const read = async (voice: Partial<VoiceSettings>) => {
      const store = partialRuntimeStore({
        getSettings: () => ({ voice: { ...getDefaultVoiceSettings(), ...voice } })
      })
      return (await new RuntimeMobileSpeechCatalog(() => store).list({})).autoStopSilenceMs
    }
    expect(await read({})).toBe(1600)
    expect(await read({ mobileAutoStopSilenceMs: 1000 })).toBe(1000)
    expect(await read({ mobileAutoStopSilenceMs: 50 })).toBe(600)
    expect(await read({ mobileAutoStopSilenceMs: 99_999 })).toBe(3000)
  })
})

describe('RuntimeMobileSpeechCatalog voice settings for the CLI', () => {
  it('writes the window, style prompt, cloud switch and personal terms, and the phone reads the window', async () => {
    let voice: VoiceSettings = getDefaultVoiceSettings()
    const store = partialRuntimeStore({
      getSettings: () => ({ voice }),
      updateSettings: (updates: { voice?: VoiceSettings }) => {
        voice = updates.voice ?? voice
      }
    })
    const catalog = new RuntimeMobileSpeechCatalog(() => store)
    const saved = await catalog.updateVoiceSettings({
      autoStopSilenceMs: 1000,
      transcriptionPrompt: '  그거 맞나요?  ',
      cloudTranscriptionVocabulary: false,
      dictationTerms: [{ term: 'docker', heardAs: '도커' }]
    })
    expect(saved).toEqual({
      autoStopSilenceMs: 1000,
      transcriptionPrompt: '그거 맞나요?',
      cloudTranscriptionVocabulary: false,
      dictationTerms: [{ term: 'docker', heardAs: '도커' }]
    })
    expect((await catalog.list({})).autoStopSilenceMs).toBe(1000)
    expect(
      (await catalog.updateVoiceSettings({ transcriptionPrompt: '' })).transcriptionPrompt
    ).toBe('')
    expect(voice.transcriptionPrompt).toBeUndefined()
    expect(voice.dictationTerms).toEqual([{ term: 'docker', heardAs: '도커' }])
  })
})
