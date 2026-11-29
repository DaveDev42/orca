import { describe, expect, it, vi } from 'vitest'
import type { MobilePushGatewayId } from '../../../shared/notifications/mobile-push-contract'
import type { PushGatewayClient, PushSendNotification } from './push-gateway-client'
import { PushGatewayRouter } from './push-gateway-router'

const NOTIFICATION: PushSendNotification = {
  notificationSeq: 1,
  notificationEpoch: 'epoch',
  source: 'terminal-bell',
  agentState: null,
  title: 't',
  body: 'b'
}

function fakeClient(name: string) {
  return {
    registerDevice: vi.fn(async () => ({ ok: true as const, registrationId: `${name}-reg` })),
    deleteDevice: vi.fn(async () => true),
    send: vi.fn(async (input: { registrationIds: readonly string[] }) => ({
      ok: true as const,
      results: input.registrationIds.map((registrationId) => ({
        registrationId,
        status: 'queued' as const
      }))
    })),
    currentClockSkewMs: vi.fn(async () => null)
  }
}

function setup(
  gatewayOf: (id: string) => MobilePushGatewayId | undefined = (id) =>
    id.startsWith('self-') ? 'self-hosted' : undefined
) {
  const official = fakeClient('official')
  const selfHosted = fakeClient('self')
  const router = new PushGatewayRouter({
    official: official as unknown as PushGatewayClient,
    selfHosted: selfHosted as unknown as PushGatewayClient,
    selfHostedAppIds: new Set(['com.davedev42.orca.mobile']),
    gatewayOf
  })
  return { official, selfHosted, router }
}

const DEVICE = {
  deviceId: 'd',
  platform: 'ios',
  token: 'tok',
  apnsEnvironment: 'production'
} as const

describe('PushGatewayRouter registration', () => {
  it('sends a listed app id to the self-hosted gateway and tags the result', async () => {
    const { official, selfHosted, router } = setup()
    const result = await router.registerDevice({ ...DEVICE, appId: 'com.davedev42.orca.mobile' })
    expect(result).toMatchObject({ ok: true, registrationId: 'self-reg', gateway: 'self-hosted' })
    expect(official.registerDevice).not.toHaveBeenCalled()
    // The gateway never sees the app id; it is a routing hint only.
    expect(selfHosted.registerDevice).toHaveBeenCalledWith(DEVICE)
  })

  it.each([undefined, 'com.stably.orca.mobile'])(
    'sends app id %s to the official gateway',
    async (appId) => {
      const { official, selfHosted, router } = setup()
      const result = await router.registerDevice({ ...DEVICE, ...(appId ? { appId } : {}) })
      expect(result).toMatchObject({ ok: true, registrationId: 'official-reg' })
      expect(result.ok && result.gateway).toBeUndefined()
      expect(selfHosted.registerDevice).not.toHaveBeenCalled()
      expect(official.registerDevice).toHaveBeenCalledTimes(1)
    }
  )

  it('does not fall back to the official gateway when the self-hosted one is down', async () => {
    const { official, selfHosted, router } = setup()
    selfHosted.registerDevice.mockResolvedValueOnce({ ok: false, reason: 'unreachable' } as never)
    const result = await router.registerDevice({ ...DEVICE, appId: 'com.davedev42.orca.mobile' })
    expect(result).toEqual({ ok: false, reason: 'unreachable' })
    expect(official.registerDevice).not.toHaveBeenCalled()
  })
})

describe('PushGatewayRouter delete', () => {
  it('deletes on the gateway that issued the registration', async () => {
    const { official, selfHosted, router } = setup()
    await router.deleteDevice('a', 'self-hosted')
    await router.deleteDevice('b')
    expect(selfHosted.deleteDevice).toHaveBeenCalledWith('a')
    expect(official.deleteDevice).toHaveBeenCalledWith('b')
  })
})

describe('PushGatewayRouter send', () => {
  it('splits registration ids per gateway and merges the results', async () => {
    const { official, selfHosted, router } = setup()
    const result = await router.send({
      registrationIds: ['o1', 'self-1', 'o2'],
      notification: NOTIFICATION
    })
    expect(official.send).toHaveBeenCalledWith({
      registrationIds: ['o1', 'o2'],
      notification: NOTIFICATION
    })
    expect(selfHosted.send).toHaveBeenCalledWith({
      registrationIds: ['self-1'],
      notification: NOTIFICATION
    })
    expect(result.ok && result.results.map((r) => r.registrationId).sort()).toEqual([
      'o1',
      'o2',
      'self-1'
    ])
  })

  it('skips a gateway that has no registrations in the batch', async () => {
    const { selfHosted, router } = setup()
    await router.send({ registrationIds: ['o1'], notification: NOTIFICATION })
    expect(selfHosted.send).not.toHaveBeenCalled()
  })

  it('treats an unknown registration as official', async () => {
    const { official, router } = setup(() => undefined)
    await router.send({ registrationIds: ['self-1'], notification: NOTIFICATION })
    expect(official.send).toHaveBeenCalledTimes(1)
  })

  it('keeps official delivery working when the self-hosted gateway is unreachable', async () => {
    const { selfHosted, router } = setup()
    selfHosted.send.mockResolvedValueOnce({ ok: false, reason: 'unreachable' } as never)
    const result = await router.send({
      registrationIds: ['o1', 'self-1'],
      notification: NOTIFICATION
    })
    expect(result.ok).toBe(true)
    expect(result.ok && result.results).toEqual([
      { registrationId: 'o1', status: 'queued' },
      // An error, not dead: the phone's registration must survive the outage.
      { registrationId: 'self-1', status: 'error' }
    ])
  })

  it('keeps self-hosted delivery working when the official gateway throws', async () => {
    const { official, router } = setup()
    official.send.mockRejectedValueOnce(new Error('boom'))
    const result = await router.send({
      registrationIds: ['o1', 'self-1'],
      notification: NOTIFICATION
    })
    expect(result.ok && result.results).toEqual([
      { registrationId: 'o1', status: 'error' },
      { registrationId: 'self-1', status: 'queued' }
    ])
  })

  it('reports one failure when every gateway fails so the dispatcher can retry', async () => {
    const { official, selfHosted, router } = setup()
    official.send.mockResolvedValueOnce({ ok: false, reason: 'unreachable' } as never)
    selfHosted.send.mockResolvedValueOnce({ ok: false, reason: 'unreachable' } as never)
    const result = await router.send({
      registrationIds: ['o1', 'self-1'],
      notification: NOTIFICATION
    })
    expect(result).toEqual({ ok: false, reason: 'unreachable' })
  })

  it('reads clock skew from the official gateway', async () => {
    const { official, router } = setup()
    official.currentClockSkewMs.mockResolvedValueOnce(5000)
    expect(await router.currentClockSkewMs()).toBe(5000)
  })
})
