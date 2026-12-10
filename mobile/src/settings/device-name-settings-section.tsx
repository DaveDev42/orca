import { useEffect, useState } from 'react'
import * as Device from 'expo-device'
import { ListRow } from '../components/list/ListGroup'
import { TextInputModal } from '../components/sheets/TextInputModal'
import { useForkTranslation } from '../fork-i18n/use-fork-translation'
import {
  loadMobileDeviceName,
  MOBILE_DEVICE_NAME_MAX_CHARS,
  saveMobileDeviceName
} from '../pairing/mobile-device-name-preference'
import { SettingsSection } from './settings-screen-frame'

/** Fork: the name paired computers show for this phone; empty uses the system's ("iPhone"). */
export function DeviceNameSettingsSection() {
  const tf = useForkTranslation()
  const [name, setName] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    let active = true
    void loadMobileDeviceName().then((stored) => {
      if (active) {
        setName(stored)
      }
    })
    return () => {
      active = false
    }
  }, [])
  const systemName = Device.deviceName ?? ''
  const title = tf('settings.deviceName.title', "This device's name")

  return (
    <>
      <SettingsSection
        footer={tf(
          'settings.deviceName.footer',
          'Shown on the computers this phone is paired with. Leave empty to use the system name.'
        )}
      >
        <ListRow
          title={title}
          value={name ?? systemName}
          navigates
          onPress={() => setEditing(true)}
        />
      </SettingsSection>
      <TextInputModal
        visible={editing}
        title={title}
        defaultValue={name ?? ''}
        placeholder={systemName}
        message={tf('settings.deviceName.limit', 'Up to {{n}} characters.', {
          n: MOBILE_DEVICE_NAME_MAX_CHARS
        })}
        allowEmpty
        onSubmit={(value) => {
          setEditing(false)
          void saveMobileDeviceName(value)
            .then(setName)
            .catch(() => {})
        }}
        onCancel={() => setEditing(false)}
      />
    </>
  )
}
