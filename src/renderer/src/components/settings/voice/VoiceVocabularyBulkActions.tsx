import { useRef } from 'react'
import { toast } from 'sonner'
import { Copy, Upload } from 'lucide-react'
import type { DictationTerm } from '../../../../../shared/speech/dictation/dictation-dictionary'
import {
  formatDictationVocabularyFile,
  mergeDictationVocabulary,
  parseDictationVocabularyFile
} from '../../../../../shared/speech/dictation/dictation-vocabulary-file'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'

/** Import a `heard as<TAB>term` list into the shown scope, or copy the shown scope out in the same format. */
export function VoiceVocabularyBulkActions({
  terms,
  onSave
}: {
  terms: readonly DictationTerm[]
  onSave: (next: DictationTerm[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const fileRef = useRef<HTMLInputElement>(null)

  const importFile = async (file: File): Promise<void> => {
    const read = parseDictationVocabularyFile(await file.text())
    const merged = mergeDictationVocabulary(terms, read.entries)
    if (merged.added > 0) {
      onSave(merged.terms)
    }
    toast.success(
      t(
        'components.settings.voice.vocabulary.imported',
        'Imported {{added}}. Already there {{duplicates}}, not terms {{skipped}}, over the limit {{overCap}}.',
        {
          added: merged.added,
          duplicates: merged.duplicates,
          skipped: read.skipped,
          overCap: merged.overCap
        }
      )
    )
  }

  const copyList = async (): Promise<void> => {
    await window.api.ui.writeClipboardText(formatDictationVocabularyFile(terms))
    toast.success(t('components.settings.voice.vocabulary.copied', 'Copied the list as TSV.'))
  }

  return (
    <div className="flex flex-wrap gap-2">
      <input
        ref={fileRef}
        type="file"
        accept=".tsv,.csv,.txt,text/plain,text/tab-separated-values,text/csv"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void importFile(file)
          }
        }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
        <Upload className="size-3.5" />
        {t('components.settings.voice.vocabulary.import', 'Import list…')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={terms.length === 0}
        onClick={() => void copyList()}
      >
        <Copy className="size-3.5" />
        {t('components.settings.voice.vocabulary.copyList', 'Copy as TSV')}
      </Button>
    </div>
  )
}
