import { describe, expect, it, vi } from 'vitest'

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
    await expect(declareMobileDevice(refused as never)).resolves.toBe(false)
  })
})
