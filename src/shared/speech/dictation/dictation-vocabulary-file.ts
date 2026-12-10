import {
  MAX_DICTATION_TERMS,
  MAX_DICTATION_TERM_LENGTH,
  type DictationTerm
} from './dictation-dictionary'

export type DictationVocabularyFileRead = {
  entries: DictationTerm[]
  /** Lines that are not a term: too many fields, no spelling, or longer than a term may be. */
  skipped: number
}

/**
 * A vocabulary list, one entry per line: `heard as<TAB>term`, or `heard as,term` when the line has no tab, or a
 * bare `term`. Blank lines and `#` comments are ignored. A line with an empty term (a removal in some generators'
 * override files) is skipped, as is anything longer than a stored term may be, so nothing is silently cut.
 */
export function parseDictationVocabularyFile(text: string): DictationVocabularyFileRead {
  const entries: DictationTerm[] = []
  let skipped = 0
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const fields = (raw.includes('\t') ? raw.split('\t') : line.split(',')).map((field) =>
      field.trim()
    )
    const [heardAs, term] = fields.length === 1 ? ['', fields[0]] : fields
    if (
      fields.length > 2 ||
      !term ||
      term.length > MAX_DICTATION_TERM_LENGTH ||
      heardAs.length > MAX_DICTATION_TERM_LENGTH
    ) {
      skipped += 1
      continue
    }
    entries.push(heardAs ? { term, heardAs } : { term })
  }
  return { entries, skipped }
}

export type DictationVocabularyMerge = {
  terms: DictationTerm[]
  added: number
  /** Already in the list, or listed twice in the import. */
  duplicates: number
  /** Left out because the list reached MAX_DICTATION_TERMS. */
  overCap: number
}

/** The current list with the imported entries appended, keeping the stored list's identity (term + heard as). */
export function mergeDictationVocabulary(
  current: readonly DictationTerm[],
  imported: readonly DictationTerm[]
): DictationVocabularyMerge {
  const terms = [...current]
  const seen = new Set(current.map(entryId))
  let added = 0
  let duplicates = 0
  let overCap = 0
  for (const entry of imported) {
    const id = entryId(entry)
    if (seen.has(id)) {
      duplicates += 1
      continue
    }
    if (terms.length >= MAX_DICTATION_TERMS) {
      overCap += 1
      continue
    }
    seen.add(id)
    terms.push(entry)
    added += 1
  }
  return { terms, added, duplicates, overCap }
}

/** The list as a file parseDictationVocabularyFile reads back to the same entries. */
export function formatDictationVocabularyFile(terms: readonly DictationTerm[]): string {
  const lines = terms
    .filter((entry) => !entry.hint)
    // A bare term with a comma keeps an empty first field, so it isn't read back as `heard as,term`.
    .map((entry) =>
      entry.heardAs || entry.term.includes(',')
        ? `${entry.heardAs ?? ''}\t${entry.term}`
        : entry.term
    )
  return `# heard as<TAB>term, or a bare term\n${lines.join('\n')}\n`
}

function entryId(entry: DictationTerm): string {
  return `${entry.term}\u0000${entry.heardAs ?? ''}`
}
