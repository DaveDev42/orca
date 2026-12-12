import { useId } from 'react'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { autoStopSilenceMs } from '../../../../../shared/speech/dictation/dictation-auto-stop-window'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsRow } from '../form-controls/SettingsFormControls'

const CHOICES_MS = [600, 800, 1000, 1200, 1400, 1600, 2000, 2500, 3000] as const
// Intl formatter caches key on option identity, so this must be a module constant.
const SECOND_UNIT_FORMAT: Intl.NumberFormatOptions = {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'short',
  maximumFractionDigits: 1
}

/** A pause length in seconds from the auto-stop range; the phone's and this computer's rows share it. */
export function VoiceQuietWindowSetting({
  label,
  description,
  currentMs,
  disabled,
  onChange
}: {
  label: string
  description: string
  currentMs: number
  disabled?: boolean
  onChange: (ms: number) => void
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const labelId = useId()
  // A value saved some other way still shows as itself.
  const choices = CHOICES_MS.some((ms) => ms === currentMs)
    ? CHOICES_MS
    : [...CHOICES_MS, currentMs].toSorted((a, b) => a - b)
  return (
    <SettingsRow
      label={label}
      description={description}
      labelId={labelId}
      control={
        <Select
          value={String(currentMs)}
          disabled={disabled}
          onValueChange={(value) => onChange(Number(value))}
        >
          <SelectTrigger size="sm" className="min-w-32" aria-labelledby={labelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((ms) => (
              <SelectItem key={ms} value={String(ms)}>
                {uiNumberFormat(SECOND_UNIT_FORMAT, intlLocale).format(ms / 1000)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}

/** How long a paired phone waits after you stop talking before it ends a tap-started dictation. */
export function VoicePhoneQuietStopSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <VoiceQuietWindowSetting
      label={t('components.settings.voice.phoneQuietStop.label', 'Phone stops after a pause of')}
      description={t(
        'components.settings.voice.phoneQuietStop.short',
        'Shorter ends phone dictation sooner after you stop talking.'
      )}
      currentMs={autoStopSilenceMs(voiceSettings)}
      onChange={(ms) => onUpdateVoiceSettings({ mobileAutoStopSilenceMs: ms })}
    />
  )
}
