// Whisper reads at most 224 prompt tokens and keeps a longer prompt's end; cloud models take more,
// but one small budget keeps every request short and the dictionary's order meaningful.
export const TRANSCRIPTION_VOCABULARY_TOKEN_BUDGET = 200

/** A rough upper estimate: about 3 ASCII characters per token, and up to 2 tokens per character of other scripts. */
export function estimateTranscriptionTokens(text: string): number {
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

// gpt-transcribe rejects the whole request for a keyword with these characters.
const UNSENDABLE_TERM = /[<>\r\n]/

/**
 * The terms a cloud request can carry, most important (first) first: distinct, trimmed, without
 * characters a provider rejects, and cut from the least important end to the token budget.
 */
export function selectTranscriptionTerms(
  terms: readonly string[],
  tokenBudget = TRANSCRIPTION_VOCABULARY_TOKEN_BUDGET
): string[] {
  const kept: string[] = []
  let used = 0
  for (const term of terms) {
    const spelling = term.trim()
    if (!spelling || UNSENDABLE_TERM.test(spelling) || kept.includes(spelling)) {
      continue
    }
    // +1 for the ", " between terms.
    const cost = estimateTranscriptionTokens(spelling) + 1
    if (used + cost > tokenBudget) {
      break
    }
    kept.push(spelling)
    used += cost
  }
  return kept
}

/** The terms as a comma list for a `prompt` field, most important last because Whisper keeps a prompt's end. */
export function buildTranscriptionPrompt(terms: readonly string[]): string | undefined {
  const kept = selectTranscriptionTerms(terms)
  return kept.length > 0 ? `${kept.toReversed().join(', ')}.` : undefined
}
