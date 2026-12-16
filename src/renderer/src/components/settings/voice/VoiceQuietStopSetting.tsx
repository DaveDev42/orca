import { useId } from 'react'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import {
  QUIET_STOP_MS_CHOICES,
  quietStopMs
} from '../../../../../shared/speech/dictation/dictation-quiet-stop'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'

const OFF_VALUE = 'off'
// Intl formatter caches key on option identity, so this must be a module constant.
const SECOND_UNIT_FORMAT: Intl.NumberFormatOptions = {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'long',
  maximumFractionDigits: 1
}

const choiceValue = (ms: number | null): string => (ms === null ? OFF_VALUE : String(ms))

type VoiceQuietStopSettingProps = {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}

/** How long a paired phone waits after you stop talking before it ends a tap-started dictation. */
export function VoiceQuietStopSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: VoiceQuietStopSettingProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const labelId = useId()
  const current = quietStopMs(voiceSettings)
  // A window saved some other way still shows as itself.
  const choices = QUIET_STOP_MS_CHOICES.some((ms) => ms === current)
    ? QUIET_STOP_MS_CHOICES
    : [...QUIET_STOP_MS_CHOICES, current].toSorted((a, b) => (a ?? 0) - (b ?? 0))
  const label = (ms: number | null): string =>
    ms === null
      ? t('components.settings.voice.quietStop.off', 'Off')
      : uiNumberFormat(SECOND_UNIT_FORMAT, intlLocale).format(ms / 1000)

  return (
    <>
      <SettingsRow
        label={t('components.settings.voice.quietStop.label', 'Phone stops when you go quiet')}
        description={t(
          'components.settings.voice.quietStop.short',
          'A dictation started with a tap on a paired phone ends this long after you stop talking.'
        )}
        labelId={labelId}
        control={
          <Select
            value={choiceValue(current)}
            onValueChange={(value) =>
              onUpdateVoiceSettings({
                mobileQuietStopMs: value === OFF_VALUE ? null : Number(value)
              })
            }
          >
            <SelectTrigger size="sm" className="min-w-32" aria-labelledby={labelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((ms) => (
                <SelectItem key={choiceValue(ms)} value={choiceValue(ms)}>
                  {label(ms)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <SettingsSwitchRow
        label={t('components.settings.voice.quietStopSend.label', 'Send after the phone stops')}
        description={t(
          'components.settings.voice.quietStopSend.short',
          'A chat message dictated on a paired phone is sent when going quiet ends the dictation.'
        )}
        checked={voiceSettings.mobileQuietStopSend === true}
        disabled={current === null}
        onChange={(checked) => onUpdateVoiceSettings({ mobileQuietStopSend: checked })}
      />
    </>
  )
}
