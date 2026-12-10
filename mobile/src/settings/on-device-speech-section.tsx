import { useEffect, useState } from 'react'
import { hasNativeSpeech } from '@orca/expo-two-way-audio'
import { ListRow } from '../components/list/ListGroup'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { useForkTranslation } from '../fork-i18n/use-fork-translation'
import { SettingsSection } from './settings-screen-frame'
import {
  DEFAULT_ON_DEVICE_SPEECH_SWITCHES,
  loadOnDeviceSpeechSwitches,
  saveOnDeviceSpeechSwitch
} from '../storage/on-device-speech-switches'
import { ON_DEVICE_SPEECH_SWITCH_ROWS } from './on-device-speech-switch-rows'

// Only where the phone has its own recognizer (iOS 26+, Android with on-device speech).
export function OnDeviceSpeechSection() {
  const tf = useForkTranslation()
  const [shown] = useState(() => hasNativeSpeech())
  const [values, setValues] = useState(DEFAULT_ON_DEVICE_SPEECH_SWITCHES)
  useEffect(() => {
    let active = true
    void loadOnDeviceSpeechSwitches().then((loaded) => {
      if (active) {
        setValues(loaded)
      }
    })
    return () => {
      active = false
    }
  }, [])
  if (!shown) {
    return null
  }
  return (
    <SettingsSection title={tf('settings.onDeviceSpeech.heading', 'ON-DEVICE DICTATION (TRIAL)')}>
      {ON_DEVICE_SPEECH_SWITCH_ROWS.map((row) => {
        const title = tf(row.titleKey, row.title)
        return (
          <ListRow
            key={row.name}
            title={title}
            subtitle={tf(row.subtitleKey, row.subtitle)}
            accessory={
              <MobileSwitch
                testID={`voice-on-device-${row.name}`}
                accessibilityLabel={title}
                value={values[row.name]}
                onValueChange={(on) => {
                  setValues((current) => ({ ...current, [row.name]: on }))
                  void saveOnDeviceSpeechSwitch(row.name, on)
                }}
              />
            }
          />
        )
      })}
      <ListRow
        key="applies"
        title={tf('settings.onDeviceSpeech.appliesNext', 'Changes apply from the next dictation.')}
        wrapTitle
      />
    </SettingsSection>
  )
}
