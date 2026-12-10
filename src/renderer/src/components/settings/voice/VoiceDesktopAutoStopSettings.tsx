import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import {
  desktopAutoStopSilenceMs,
  desktopAutoStopSwitches
} from '../../../../../shared/speech/dictation/dictation-auto-stop-window'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { VoiceQuietWindowSetting } from './VoicePhoneQuietStopSetting'

/**
 * This computer's pause stop, with the phone's defaults: a tap-started dictation ends after a pause,
 * and can send what it heard. A terminal's Enter runs the line, so it has its own switch, off.
 */
export function VoiceDesktopAutoStopSettings({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const switches = desktopAutoStopSwitches(voiceSettings)
  return (
    <>
      <SettingsSwitchRow
        label={t('components.settings.voice.desktopAutoStop.label', 'Stop after a pause')}
        description={t(
          'components.settings.voice.desktopAutoStop.short',
          'A dictation you started with a tap ends when you stop talking. Holding the key or mic records until you let go.'
        )}
        checked={switches.autoStop}
        onChange={() => onUpdateVoiceSettings({ desktopAutoStop: !switches.autoStop })}
      />
      <VoiceQuietWindowSetting
        label={t('components.settings.voice.desktopQuietStop.label', 'Pause length')}
        description={t(
          'components.settings.voice.desktopQuietStop.short',
          'Shorter ends dictation on this computer sooner after you stop talking.'
        )}
        currentMs={desktopAutoStopSilenceMs(voiceSettings)}
        disabled={!switches.autoStop}
        onChange={(ms) => onUpdateVoiceSettings({ desktopAutoStopSilenceMs: ms })}
      />
      <SettingsSwitchRow
        label={t('components.settings.voice.desktopAutoSend.label', 'Send after a pause')}
        description={t(
          'components.settings.voice.desktopAutoSend.short',
          'A chat message or comment you dictated is sent when the pause ends the dictation.'
        )}
        checked={switches.autoSend}
        disabled={!switches.autoStop}
        onChange={() => onUpdateVoiceSettings({ desktopAutoSend: !switches.autoSend })}
      />
      <SettingsSwitchRow
        label={t(
          'components.settings.voice.desktopTerminalEnter.label',
          'Press Enter in terminals after a pause'
        )}
        description={t(
          'components.settings.voice.desktopTerminalEnter.short',
          'Runs the dictated line. Off, the words wait in the terminal for you to check them.'
        )}
        checked={switches.terminalEnter}
        disabled={!switches.autoStop}
        onChange={() =>
          onUpdateVoiceSettings({ desktopTerminalAutoEnter: !switches.terminalEnter })
        }
      />
    </>
  )
}
