import { describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => new Map<string, string>())
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void stored.set(key, value),
    removeItem: async (key: string) => void stored.delete(key)
  }
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('expo-device', () => ({ deviceName: 'Alex-iPhone', modelName: 'iPhone 17 Pro' }))
vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      name: 'Orca Dave',
      ios: { bundleIdentifier: 'com.davedev42.orca.mobile', buildNumber: '1019' }
    }
  }
}))

import { currentMobileDeviceIdentity, declareMobileDevice } from './mobile-device-identity'
import { createMobileDeviceDeclarationSync } from './mobile-device-declaration-sync'
import { normalizeMobileDeviceName, saveMobileDeviceName } from './mobile-device-name-preference'

describe('mobile device identity', () => {
  it('reports the device name, model, app and build', () => {
    expect(currentMobileDeviceIdentity()).toEqual({
      deviceName: 'Alex-iPhone',
      modelName: 'iPhone 17 Pro',
      appId: 'com.davedev42.orca.mobile',
      appName: 'Orca Dave',
      buildNumber: '1019'
    })
  })

  it('sends the claim and tolerates a host that refuses the method', async () => {
    const accepted = {
      sendRequest: vi.fn(async () => ({
        id: 'x',
        ok: true as const,
        result: {},
        _meta: { runtimeId: 'r' }
      }))
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    await declareMobileDevice(accepted as never)
    expect(accepted.sendRequest).toHaveBeenCalledWith(
      'pairing.declareMobileDevice',
      expect.objectContaining({ appName: 'Orca Dave', deviceName: 'Alex-iPhone' }),
      expect.anything()
    )
    const refused = {
      sendRequest: vi.fn(async () => {
        throw new Error('unknown_method')
      })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    await expect(declareMobileDevice(refused as never)).resolves.toBe(false)
  })

  it('names the device with the name set in Settings, and the system name when it is cleared', async () => {
    await saveMobileDeviceName('  Alex-iPhone15Pro  ')
    expect(currentMobileDeviceIdentity()?.deviceName).toBe('Alex-iPhone15Pro')
    await saveMobileDeviceName('   ')
    expect(currentMobileDeviceIdentity()?.deviceName).toBe('Alex-iPhone')
  })

  it('keeps a saved name within the identity limit', () => {
    expect(normalizeMobileDeviceName('x'.repeat(90))).toHaveLength(80)
    expect(normalizeMobileDeviceName('')).toBeNull()
    expect(normalizeMobileDeviceName(3)).toBeNull()
  })

  it('declares once per connection and again when the name changes while connected', async () => {
    const declare = vi.fn(async () => true)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    const sync = createMobileDeviceDeclarationSync({ sendRequest: vi.fn() } as never, declare)
    sync.sync('connected')
    sync.sync('connected')
    expect(declare).toHaveBeenCalledTimes(1)
    await saveMobileDeviceName('Alex-iPhone15Pro')
    expect(declare).toHaveBeenCalledTimes(2)
    sync.sync('disconnected')
    await saveMobileDeviceName('Kitchen iPhone')
    expect(declare).toHaveBeenCalledTimes(2)
    sync.sync('connected')
    expect(declare).toHaveBeenCalledTimes(3)
    sync.dispose()
    await saveMobileDeviceName('')
    expect(declare).toHaveBeenCalledTimes(3)
  })
})
