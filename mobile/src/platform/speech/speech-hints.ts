// Vocabulary hints for the phone's own recognizer: distinct, trimmed, short terms in the desktop's order (repo terms,
// then personal), at most the cap. Long entries are skipped rather than cut, since a cut term is a wrong term.
// Pure and zod-free: both the page and the shell import it.

/** Apple documents 100 contextual strings as its ceiling; Android documents none, so it gets the same. */
export const SPEECH_HINT_CAP = 100
/** Apple advises one or two words per phrase. */
export const SPEECH_HINT_MAX_CHARS = 64

export function capSpeechHints(terms: readonly string[], cap: number = SPEECH_HINT_CAP): string[] {
  const seen = new Set<string>()
  const hints: string[] = []
  for (const raw of terms) {
    if (hints.length >= cap) {
      break
    }
    const term = raw.trim()
    if (term.length === 0 || term.length > SPEECH_HINT_MAX_CHARS || seen.has(term)) {
      continue
    }
    seen.add(term)
    hints.push(term)
  }
  return hints
}
