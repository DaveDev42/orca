import type { DeviceRegistryStore } from './device-registry-store'
import {
  isDefaultMobileDeviceName,
  mobileDeviceLabel,
  sameMobileDeviceIdentity,
  type MobileDeviceIdentity
} from '../../../../../shared/remote-runtime/pairing/mobile-device-identity-contract'

/** Fork: the device and app a paired phone declares about itself (pairing.declareMobileDevice). */
export class DeviceRegistryMobileIdentity {
  constructor(private readonly store: Pick<DeviceRegistryStore, 'getDevice' | 'replaceRow'>) {}

  /**
   * A phone's claimed device and app. A row still named by the offer's default ("Mobile <date>"),
   * by the previous claim, or by the bare device name the phone registered its key with ("iPhone")
   * takes the new label; a name anyone set by hand is kept.
   */
  setMobileIdentity(deviceId: string, identity: MobileDeviceIdentity): boolean {
    const current = this.store.getDevice(deviceId)
    if (current?.scope !== 'mobile') {
      return false
    }
    const previousLabel = mobileDeviceLabel(current.mobileIdentity)
    const label = mobileDeviceLabel(identity)
    const rename =
      label !== null &&
      label !== current.name &&
      (isDefaultMobileDeviceName(current.name) ||
        current.name === previousLabel ||
        current.name === current.mobileIdentity?.deviceName ||
        current.name === identity.deviceName)
    if (sameMobileDeviceIdentity(current.mobileIdentity, identity) && !rename) {
      return true
    }
    return this.store.replaceRow(deviceId, (device) => ({
      ...device,
      mobileIdentity: identity,
      ...(rename && label ? { name: label } : {})
    }))
  }
}
