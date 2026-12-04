import type { VoiceSettings } from '../speech-types'

// Whisper reads at most 224 prompt tokens (half its 448-token text window) and keeps a longer prompt's end.
export const TRANSCRIPTION_PROMPT_TOKEN_BUDGET = 200

/** A rough upper estimate: about 3 ASCII characters per token, and up to 2 tokens per character of other scripts. */
export function estimateTranscriptionPromptTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80) {
      ascii += 1
    } else {
      other += 1
    }
  }
  return Math.ceil(ascii / 3) + other * 2
}

/**
 * The prompt a transcription request carries: the terms as a comma list, most important (first) last because
 * Whisper keeps a long prompt's end, with terms dropped from the least important end to stay within the budget.
 * Undefined when there is nothing to say, so the request goes out without a prompt.
 */
export function buildTranscriptionPrompt(input: {
  terms?: readonly string[]
  tokenBudget?: number
}): string | undefined {
  const budget = input.tokenBudget ?? TRANSCRIPTION_PROMPT_TOKEN_BUDGET
  const kept: string[] = []
  for (const term of input.terms ?? []) {
    const spelling = term.trim()
    if (!spelling || kept.includes(spelling)) {
      continue
    }
    if (estimateTranscriptionPromptTokens(termList([...kept, spelling])) > budget) {
      break
    }
    kept.push(spelling)
  }
  return kept.length > 0 ? termList(kept) : undefined
}

function termList(terms: readonly string[]): string {
  return `${terms.toReversed().join(', ')}.`
}

export type TranscriptionPromptSettings = Pick<VoiceSettings, 'cloudTranscriptionVocabulary'>

/**
 * Prompts for one dictation. A local Whisper model always gets the vocabulary; a cloud or OpenAI-compatible
 * request gets it only when the user turned that on, since it sends the terms off the machine.
 */
export function dictationTranscriptionPrompts(
  voice: Partial<TranscriptionPromptSettings> | undefined,
  vocabulary: readonly string[]
): { local: string | undefined; cloud: string | undefined } {
  return {
    local: buildTranscriptionPrompt({ terms: vocabulary }),
    cloud: buildTranscriptionPrompt({
      terms: voice?.cloudTranscriptionVocabulary === true ? vocabulary : []
    })
  }
}
