import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../../../shared/file-write/windows-transient-lock-removal'
import {
  mobileDeviceLabel,
  parseMobileDeviceIdentity
} from '../../../../../shared/remote-runtime/pairing/mobile-device-identity-contract'
import { DeviceRegistry } from './device-registry'
import { DEVICE_REGISTRY_FILENAME } from './mobile-pairing-files'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-device-registry-identity-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

const iphone = {
  deviceName: 'Alex-iPhone',
  appName: 'Orca Dave',
  appId: 'com.davedev42.orca.mobile',
  buildNumber: '1019'
}

describe('mobile device identity', () => {
  it('labels "<device> · <app>" with fallbacks', () => {
    expect(mobileDeviceLabel(iphone)).toBe('Alex-iPhone · Orca Dave')
    expect(
      mobileDeviceLabel({
        modelName: 'iPad Pro',
        appId: 'com.stably.orca.mobile'
      })
    ).toBe('iPad Pro · com.stably.orca.mobile')
    expect(mobileDeviceLabel({ buildNumber: '1' })).toBeNull()
    expect(mobileDeviceLabel(null)).toBeNull()
  })

  it('drops malformed fields and keeps nothing for junk', () => {
    expect(parseMobileDeviceIdentity({ deviceName: 3, appName: 'Orca', extra: 'x' })).toEqual({
      appName: 'Orca'
    })
    expect(parseMobileDeviceIdentity('nope')).toBeNull()
    expect(parseMobileDeviceIdentity({ deviceName: 'x'.repeat(200) })).toBeNull()
  })

  it('renames a default-named phone and refreshes the label when the claim changes', () => {
    const registry = new DeviceRegistry(dir)
    const phone = registry.addDevice('Mobile 12/7/2026', 'mobile')
    expect(registry.setMobileIdentity(phone.deviceId, iphone)).toBe(true)
    expect(registry.getDevice(phone.deviceId)?.name).toBe('Alex-iPhone · Orca Dave')
    registry.setMobileIdentity(phone.deviceId, {
      ...iphone,
      deviceName: 'Dave iPhone 2'
    })
    expect(registry.getDevice(phone.deviceId)?.name).toBe('Dave iPhone 2 · Orca Dave')
    expect(registry.getDevice(phone.deviceId)?.mobileIdentity?.buildNumber).toBe('1019')
  })

  it('renames a row named by the bare device name its key was registered with', () => {
    const registry = new DeviceRegistry(dir)
    // iOS 16+ reports only "iPhone"; the key registration names the row after it.
    const phone = registry.addDevice('iPhone', 'mobile')
    registry.setMobileIdentity(phone.deviceId, { ...iphone, deviceName: 'iPhone' })
    expect(registry.getDevice(phone.deviceId)?.name).toBe('iPhone · Orca Dave')

    // A row a host from before this rule left named "iPhone" with a claim already on it.
    const older = registry.addDevice('Mobile 1/3/2026', 'mobile')
    registry.setMobileIdentity(older.deviceId, { ...iphone, deviceName: 'iPhone' })
    const file = join(dir, DEVICE_REGISTRY_FILENAME)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test reads back a JSON row it just wrote.
    const rows = JSON.parse(readFileSync(file, 'utf8')) as { deviceId: string; name: string }[]
    rows.find((row) => row.deviceId === older.deviceId)!.name = 'iPhone'
    writeFileSync(file, JSON.stringify(rows))
    const reloaded = new DeviceRegistry(dir)
    expect(reloaded.getDevice(older.deviceId)?.name).toBe('iPhone')
    // The owner then names the phone in the app's Settings.
    reloaded.setMobileIdentity(older.deviceId, { ...iphone, deviceName: 'Alex-iPhone15Pro' })
    expect(reloaded.getDevice(older.deviceId)?.name).toBe('Alex-iPhone15Pro · Orca Dave')
  })

  it('keeps a name that was set by hand', () => {
    const registry = new DeviceRegistry(dir)
    const phone = registry.addDevice('Kitchen iPad', 'mobile')
    registry.setMobileIdentity(phone.deviceId, iphone)
    const row = registry.getDevice(phone.deviceId)
    expect(row?.name).toBe('Kitchen iPad')
    expect(row?.mobileIdentity?.appName).toBe('Orca Dave')
  })

  it('ignores non-mobile rows and unknown ids', () => {
    const registry = new DeviceRegistry(dir)
    const desktop = registry.addDevice('desktop', 'runtime')
    expect(registry.setMobileIdentity(desktop.deviceId, iphone)).toBe(false)
    expect(registry.setMobileIdentity('missing', iphone)).toBe(false)
  })

  it('persists the claim additively and loads rows that have none', () => {
    const registry = new DeviceRegistry(dir)
    const old = registry.addDevice('Mobile 1/1/2026', 'mobile')
    const phone = registry.addDevice('Mobile 1/2/2026', 'mobile')
    registry.setMobileIdentity(phone.deviceId, iphone)
    const rows = JSON.parse(readFileSync(join(dir, DEVICE_REGISTRY_FILENAME), 'utf8'))
    expect(
      rows.find((r: { deviceId: string }) => r.deviceId === old.deviceId).mobileIdentity
    ).toBeUndefined()
    const reloaded = new DeviceRegistry(dir)
    expect(reloaded.getDevice(phone.deviceId)?.mobileIdentity).toEqual(iphone)
    expect(reloaded.getDevice(old.deviceId)?.mobileIdentity).toBeUndefined()
  })
})
