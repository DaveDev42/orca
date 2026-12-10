import { useCallback, useEffect, useState } from 'react'
import { AppState, Platform } from 'react-native'
import {
  getAudioTunables,
  getMicrophoneModes,
  setAudioTunable,
  showMicrophoneModePicker
} from '@orca/expo-two-way-audio'
import { ListRow } from '../components/list/ListGroup'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { useForkTranslation } from '../fork-i18n/use-fork-translation'
import type { Translate } from '../i18n/mobile-i18n'
import { SettingsSection } from './settings-screen-frame'
// The Voice screen takes the fork's sections from here, so its own imports stay within its line budget.
import { VoiceAutoStopSection } from './voice-auto-stop-section'
import { VoiceTranscribeOnSection } from './voice-transcribe-on-section'
import { OnDeviceSpeechSection } from './on-device-speech-section'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  AUDIO_TUNING_ROWS,
  audioTuningRowDisabled,
  audioTuningValues,
  microphoneModeNeedsHint
} from './voice-audio-tuning-model'

function modeName(tf: Translate, mode: string): string {
  switch (mode) {
    case 'voiceIsolation':
      return tf('settings.voiceAudioTuning.modeVoiceIsolation', 'Voice Isolation')
    case 'wideSpectrum':
      return tf('settings.voiceAudioTuning.modeWideSpectrum', 'Wide Spectrum')
    default:
      return tf('settings.voiceAudioTuning.modeStandard', 'Standard')
  }
}

// iOS only, and only on a binary whose audio module has the switches (Orca Dave 1036 and later).
export function VoiceAudioTuningSection() {
  const tf = useForkTranslation()
  const colors = useMobileColors()
  const [saved] = useState(() => (Platform.OS === 'ios' ? getAudioTunables() : null))
  const [values, setValues] = useState(() => audioTuningValues(saved))
  const [modes, setModes] = useState(() => (Platform.OS === 'ios' ? getMicrophoneModes() : null))
  const refreshModes = useCallback(() => setModes(getMicrophoneModes()), [])
  useEffect(() => {
    // The picker is a system sheet; read the mode again when the app comes back to the front.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshModes()
      }
    })
    return () => subscription.remove()
  }, [refreshModes])
  if (saved === null) {
    return null
  }
  const modeTitle = tf('settings.voiceAudioTuning.micModeTitle', 'Mic mode')
  return (
    <SettingsSection title={tf('settings.voiceAudioTuning.heading', 'DICTATION AUDIO (TRIAL)')}>
      {modes ? (
        <ListRow
          key="mic-mode"
          title={modeTitle}
          subtitle={tf(
            'settings.voiceAudioTuning.micModeSubtitle',
            'Chosen: {{preferred}} · now: {{active}}',
            { preferred: modeName(tf, modes.preferred), active: modeName(tf, modes.active) }
          )}
          {...(microphoneModeNeedsHint(modes)
            ? {
                subtitleNote: {
                  text: tf(
                    'settings.voiceAudioTuning.micModeHint',
                    'Not Voice Isolation. Tap to change it.'
                  ),
                  color: colors.textSecondary
                }
              }
            : {})}
          value={tf('settings.voiceAudioTuning.micModeChange', 'Change')}
          navigates
          onPress={() => showMicrophoneModePicker()}
          testID="voice-mic-mode"
        />
      ) : null}
      {AUDIO_TUNING_ROWS.map((row) => {
        const title = tf(row.titleKey, row.title)
        const disabled = audioTuningRowDisabled(row, values)
        return (
          <ListRow
            key={row.name}
            title={title}
            subtitle={tf(row.subtitleKey, row.subtitle)}
            disabled={disabled}
            accessory={
              <MobileSwitch
                testID={`voice-audio-${row.name}`}
                accessibilityLabel={title}
                value={values[row.name]}
                disabled={disabled}
                onValueChange={(on) => {
                  if (setAudioTunable(row.name, on)) {
                    setValues((current) => ({ ...current, [row.name]: on }))
                  }
                }}
              />
            }
          />
        )
      })}
      <ListRow
        key="applies"
        title={tf(
          'settings.voiceAudioTuning.appliesNext',
          'Changes apply from the next recording.'
        )}
        wrapTitle
      />
    </SettingsSection>
  )
}

/** Auto-stop, upstream's engine choice, then the phone's own trial switches: on-device dictation and audio. */
export function VoiceForkSections() {
  return (
    <>
      <VoiceAutoStopSection first={false} />
      <VoiceTranscribeOnSection />
      <OnDeviceSpeechSection />
      <VoiceAudioTuningSection />
    </>
  )
}
