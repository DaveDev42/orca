import { isRefusedByHost } from '#shared/older-versions/hosts-before'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { getOptionalStringFlag, getOptionalPositiveIntegerFlag } from '../arguments/flags'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import type { RuntimeRpcSuccess } from '#shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { DictationTerm } from '#shared/speech/dictation/dictation-dictionary'
import {
  formatDictationVocabularyFile,
  mergeDictationVocabulary,
  parseDictationVocabularyFile
} from '#shared/speech/dictation/dictation-vocabulary-file'

type VoiceSettingsState = {
  autoStopSilenceMs: number
  transcriptionPrompt: string
  cloudTranscriptionVocabulary: boolean
  dictationTerms: DictationTerm[]
}

async function callVoiceSettings(
  client: Pick<HandlerContext['client'], 'call'>,
  method: 'speech.voiceSettings.get' | 'speech.voiceSettings.update',
  params?: Record<string, unknown>
): Promise<RuntimeRpcSuccess<VoiceSettingsState>> {
  try {
    return params === undefined
      ? await client.call<VoiceSettingsState>(method)
      : await client.call<VoiceSettingsState>(method, params)
  } catch (error) {
    // No upstream release has these methods, so this is not about the host's age.
    if (isRefusedByHost(error)) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'This Orca server cannot change dictation settings from the CLI yet. Update Orca on the server and try again.'
      )
    }
    throw error
  }
}

// Lengths and counts only: the prompt and the terms are the user's words.
function formatVoiceSettings(state: VoiceSettingsState): string {
  return [
    `Phone auto-stop after quiet: ${state.autoStopSilenceMs} ms`,
    `Style prompt: ${state.transcriptionPrompt ? `${state.transcriptionPrompt.length} characters` : 'none'}`,
    `Vocabulary in cloud prompts: ${state.cloudTranscriptionVocabulary ? 'on' : 'off'}`,
    `Personal vocabulary: ${state.dictationTerms.length} entries`
  ].join('\n')
}

function readOnOff(flags: Map<string, string | boolean>, name: string): boolean | undefined {
  const value = getOptionalStringFlag(flags, name)?.toLowerCase()
  if (value === undefined) {
    return undefined
  }
  if (value !== 'on' && value !== 'off') {
    throw new RuntimeClientError('invalid_argument', `--${name} takes on or off`)
  }
  return value === 'on'
}

export const SPEECH_VOICE_HANDLERS: Record<string, CommandHandler> = {
  'speech settings show': async ({ client, json }) => {
    printResult(
      await callVoiceSettings(client, 'speech.voiceSettings.get'),
      json,
      formatVoiceSettings
    )
  },
  'speech settings set': async ({ client, json, flags, cwd }) => {
    const autoStopSilenceMs = getOptionalPositiveIntegerFlag(flags, 'auto-stop-ms')
    const transcriptionPrompt = await readTextOrFileFlag(flags, cwd, 'style-prompt', false)
    const cloudTranscriptionVocabulary = readOnOff(flags, 'cloud-vocabulary')
    const params = {
      ...(autoStopSilenceMs !== undefined ? { autoStopSilenceMs } : {}),
      ...(transcriptionPrompt !== undefined
        ? { transcriptionPrompt: transcriptionPrompt.trim() }
        : {}),
      ...(cloudTranscriptionVocabulary !== undefined ? { cloudTranscriptionVocabulary } : {})
    }
    if (Object.keys(params).length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --auto-stop-ms, --style-prompt(-file) or --cloud-vocabulary'
      )
    }
    printResult(
      await callVoiceSettings(client, 'speech.voiceSettings.update', params),
      json,
      formatVoiceSettings
    )
  },
  'speech vocabulary import': async ({ client, json, flags, cwd }) => {
    const text = await readTextOrFileFlag(flags, cwd, 'list', true)
    const read = parseDictationVocabularyFile(text ?? '')
    const current = await callVoiceSettings(client, 'speech.voiceSettings.get')
    const merged = mergeDictationVocabulary(current.result.dictationTerms, read.entries)
    const saved =
      merged.added > 0
        ? await callVoiceSettings(client, 'speech.voiceSettings.update', {
            dictationTerms: merged.terms
          })
        : current
    const summary = {
      ...saved,
      result: {
        added: merged.added,
        duplicates: merged.duplicates,
        skipped: read.skipped,
        overCap: merged.overCap,
        entries: saved.result.dictationTerms.length
      }
    }
    printResult(
      summary,
      json,
      (r) =>
        `Added ${r.added}, already there ${r.duplicates}, not terms ${r.skipped}, over the limit ${r.overCap}. The list has ${r.entries} entries.`
    )
  },
  'speech vocabulary export': async ({ client }) => {
    const current = await callVoiceSettings(client, 'speech.voiceSettings.get')
    process.stdout.write(formatDictationVocabularyFile(current.result.dictationTerms))
  }
}
