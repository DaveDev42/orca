import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  parseMobilePushRegistration,
  type MobilePushRegistration
} from '../../../shared/notifications/mobile-push-contract'
import { DesktopPushService } from './desktop-push-service'
import { PushGatewayRouter, type PushGatewayPort } from './push-gateway-router'
import { PushUnregisterOutbox } from './push-unregister-outbox'

const FILTER = { onlyWhenDesktopAway: false }
const DAVE_APP = 'com.davedev42.orca.mobile'

function fakeClient(name: string) {
  return {
    registerDevice: vi.fn<PushGatewayPort['registerDevice']>(async () => ({
      ok: true,
      registrationId: `${name}-reg`
    })),
    deleteDevice: vi.fn<PushGatewayPort['deleteDevice']>(async () => true),
    send: vi.fn<PushGatewayPort['send']>(async (input) => ({
      ok: true,
      results: input.registrationIds.map((registrationId) => ({
        registrationId,
        status: 'queued'
      }))
    })),
    currentClockSkewMs: vi.fn<PushGatewayPort['currentClockSkewMs']>(async () => null)
  }
}

function setup() {
  const devices = new Map<
    string,
    { deviceId: string; scope: 'mobile'; pushRegistration?: MobilePushRegistration }
  >()
  for (const deviceId of ['official-phone', 'dave-phone']) {
    devices.set(deviceId, { deviceId, scope: 'mobile' })
  }
  const registry = {
    getDevice: (id: string) => devices.get(id) ?? null,
    listDevices: () => [...devices.values()],
    setPushRegistration: (id: string, registration: MobilePushRegistration | null) => {
      const device = devices.get(id)
      if (!device) {
        return false
      }
      if (registration) {
        device.pushRegistration = registration
      } else {
        delete device.pushRegistration
      }
      return true
    }
  }
  const outbox = new PushUnregisterOutbox(mkdtempSync(join(tmpdir(), 'orca-push-dual-')))
  const official = fakeClient('official')
  const selfHosted = fakeClient('self')
  const router = new PushGatewayRouter({
    official: official,
    selfHosted: selfHosted,
    selfHostedAppIds: new Set([DAVE_APP]),
    gatewayOf: (registrationId) =>
      [...devices.values()].find((d) => d.pushRegistration?.registrationId === registrationId)
        ?.pushRegistration?.gateway
  })
  const runtime = { setMobilePushRegistrar: vi.fn(), onNotificationDispatched: vi.fn() }
  const runtimeRpc = {
    getE2EEKeypair: () => ({}),
    getDeviceRegistry: () => registry,
    getPushUnregisterOutbox: () => outbox,
    setOnPushUnregisterQueued: vi.fn()
  }
  const service = DesktopPushService.create({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service touches only the faked members.
    runtime: runtime as never,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service touches only the faked members.
    runtimeRpc: runtimeRpc as never,
    gatewayUrl: 'https://push.onorca.dev',
    client: router
  })!
  return { service, devices, outbox, official, selfHosted }
}

const TOKEN = {
  platform: 'ios',
  token: 'tok',
  apnsEnvironment: 'production',
  filter: FILTER
} as const

describe('DesktopPushService with two gateways', () => {
  it('stores which gateway holds each phone and tests each on its own gateway', async () => {
    const { service, devices, official, selfHosted } = setup()
    await service.register({ ...TOKEN, deviceId: 'official-phone' })
    await service.register({ ...TOKEN, deviceId: 'dave-phone', appId: DAVE_APP })

    expect(devices.get('official-phone')?.pushRegistration?.gateway).toBeUndefined()
    expect(devices.get('dave-phone')?.pushRegistration?.gateway).toBe('self-hosted')

    await service.test('official-phone')
    await service.test('dave-phone')
    expect(official.send.mock.calls[0][0].registrationIds).toEqual(['official-reg'])
    expect(selfHosted.send.mock.calls[0][0].registrationIds).toEqual(['self-reg'])
  })

  it('unregisters on the gateway that issued the registration', async () => {
    const { service, official, selfHosted, outbox } = setup()
    await service.register({ ...TOKEN, deviceId: 'dave-phone', appId: DAVE_APP })
    await service.register({ ...TOKEN, deviceId: 'official-phone' })

    await service.unregister('dave-phone')
    await service.unregister('official-phone')
    await service.flushUnregisterOutbox()

    expect(selfHosted.deleteDevice).toHaveBeenCalledWith('self-reg')
    expect(official.deleteDevice).toHaveBeenCalledWith('official-reg')
    expect(official.deleteDevice).toHaveBeenCalledTimes(1)
    expect(outbox.pending()).toEqual([])
  })

  it('keeps a self-hosted delete queued while only that gateway is down', async () => {
    const { service, selfHosted, official, outbox } = setup()
    await service.register({ ...TOKEN, deviceId: 'dave-phone', appId: DAVE_APP })
    selfHosted.deleteDevice.mockResolvedValue(false)

    await service.unregister('dave-phone')
    await service.flushUnregisterOutbox()

    expect(outbox.pending()).toMatchObject([{ registrationId: 'self-reg', gateway: 'self-hosted' }])
    expect(official.deleteDevice).not.toHaveBeenCalled()
  })
})

describe('persisted registrations', () => {
  const base = { registrationId: 'r', filter: {}, expiresAt: 1 }

  it('reads a row written before dual-gateway routing as the official gateway', () => {
    expect(parseMobilePushRegistration(base)).toEqual(base)
  })

  it('round-trips the self-hosted marker and drops unknown ones', () => {
    expect(parseMobilePushRegistration({ ...base, gateway: 'self-hosted' })?.gateway).toBe(
      'self-hosted'
    )
    expect(parseMobilePushRegistration({ ...base, gateway: 'other' })).toEqual(base)
  })
})
