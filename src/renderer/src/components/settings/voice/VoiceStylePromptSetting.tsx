import { useId, useState } from 'react'
import { MAX_TRANSCRIPTION_STYLE_PROMPT_LENGTH } from '../../../../../shared/speech/dictation/transcription-prompt'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Label } from '../../ui/label'
import { Textarea } from '../../ui/textarea'
import { SettingsRow } from '../form-controls/SettingsFormControls'

/** A sample of how dictated sentences should look, for Whisper and OpenAI-compatible models; collapsed until Edit. */
export function VoiceStylePromptSetting({
  prompt,
  onSave
}: {
  prompt: string | undefined
  onSave: (prompt: string | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const saved = prompt?.trim() ? prompt.trim() : undefined
  const label = t('components.settings.voice.stylePrompt.label', 'Style prompt')
  if (draft === null) {
    return (
      <SettingsRow
        label={label}
        description={
          saved ??
          t(
            'components.settings.voice.stylePrompt.empty',
            'None. Sample sentences here steer punctuation and spelling in Whisper and OpenAI-compatible models.'
          )
        }
        control={
          <Button variant="outline" size="sm" onClick={() => setDraft(saved ?? '')}>
            {t('components.settings.voice.stylePrompt.edit', 'Edit')}
          </Button>
        }
      />
    )
  }
  const save = (): void => {
    const text = draft.trim()
    onSave(text || undefined)
    setDraft(null)
  }
  return (
    <div data-settings-row="" className="space-y-2 py-3">
      <div className="space-y-1">
        <Label htmlFor={fieldId}>{label}</Label>
        <p className="text-xs text-muted-foreground">
          {t(
            'components.settings.voice.stylePrompt.hint',
            'Write a sentence or two the way you want dictation to come out. Leave empty for none.'
          )}
        </p>
      </div>
      <Textarea
        id={fieldId}
        value={draft}
        rows={3}
        maxLength={MAX_TRANSCRIPTION_STYLE_PROMPT_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setDraft(null)}>
          {t('components.settings.voice.stylePrompt.cancel', 'Cancel')}
        </Button>
        <Button size="sm" onClick={save}>
          {t('components.settings.voice.stylePrompt.save', 'Save')}
        </Button>
      </div>
    </div>
  )
}
