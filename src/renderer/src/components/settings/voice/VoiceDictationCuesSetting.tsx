import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'

/** The phone's start and stop tones, on this computer; on unless muted here. */
export function VoiceDictationCuesSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const on = voiceSettings.dictationCues !== false
  return (
    <SettingsSwitchRow
      label={t('components.settings.voice.dictationCues.label', 'Start and stop sounds')}
      description={t(
        'components.settings.voice.dictationCues.short',
        'A short tone when dictation starts listening and when it stops.'
      )}
      checked={on}
      onChange={() => onUpdateVoiceSettings({ dictationCues: !on })}
    />
  )
}
