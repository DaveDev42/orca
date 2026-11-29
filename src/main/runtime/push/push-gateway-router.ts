// Splits push traffic between the default gateway and an optional self-hosted one; one dead gateway never blocks the other.
import type {
  MobilePushApnsEnvironment,
  MobilePushGatewayId,
  MobilePushPlatform
} from '../../../shared/notifications/mobile-push-contract'
import { PushGatewayClient } from './push-gateway-client'
import type { PushSendNotification, PushSendResult } from './push-gateway-client'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import type { PushGatewayResult } from './push-gateway-response'

/** What the dispatcher, badge sync and service need from a gateway; the router and a bare client both fit. */
export type PushGatewayPort = {
  currentClockSkewMs(): Promise<number | null>
  registerDevice(input: {
    deviceId: string
    platform: MobilePushPlatform
    token: string
    apnsEnvironment?: MobilePushApnsEnvironment
    appId?: string
  }): Promise<PushGatewayResult<{ registrationId: string; gateway?: MobilePushGatewayId }>>
  deleteDevice(registrationId: string, gateway?: MobilePushGatewayId): Promise<boolean>
  send(input: {
    registrationIds: readonly string[]
    notification: PushSendNotification
  }): Promise<PushGatewayResult<{ results: readonly PushSendResult[] }>>
}

type GatewayClient = Pick<PushGatewayClient, 'registerDevice' | 'deleteDevice' | 'send'>

export type PushGatewayRouterOptions = {
  official: PushGatewayClient
  selfHosted: GatewayClient
  /** Bundle ids the self-hosted gateway can reach. */
  selfHostedAppIds: ReadonlySet<string>
  /** Gateway that holds a registration; undefined means the default gateway. */
  gatewayOf: (registrationId: string) => MobilePushGatewayId | undefined
}

export class PushGatewayRouter implements PushGatewayPort {
  constructor(private readonly options: PushGatewayRouterOptions) {}

  currentClockSkewMs(): Promise<number | null> {
    return this.options.official.currentClockSkewMs()
  }

  async registerDevice(input: Parameters<PushGatewayPort['registerDevice']>[0]) {
    const { appId, ...gatewayInput } = input
    const selfHosted = appId !== undefined && this.options.selfHostedAppIds.has(appId)
    const result = await (
      selfHosted ? this.options.selfHosted : this.options.official
    ).registerDevice(gatewayInput)
    if (!result.ok) {
      return result
    }
    return selfHosted
      ? { ...result, gateway: 'self-hosted' as const }
      : { ...result, gateway: undefined }
  }

  deleteDevice(registrationId: string, gateway?: MobilePushGatewayId): Promise<boolean> {
    return (
      gateway === 'self-hosted' ? this.options.selfHosted : this.options.official
    ).deleteDevice(registrationId)
  }

  async send(input: Parameters<PushGatewayPort['send']>[0]) {
    const official: string[] = []
    const selfHosted: string[] = []
    for (const registrationId of input.registrationIds) {
      ;(this.options.gatewayOf(registrationId) === 'self-hosted' ? selfHosted : official).push(
        registrationId
      )
    }
    const groups = [
      { ids: official, client: this.options.official },
      { ids: selfHosted, client: this.options.selfHosted }
    ].filter((group) => group.ids.length > 0)
    const settled = await Promise.all(
      groups.map(async (group) => {
        try {
          return await group.client.send({
            ...input,
            registrationIds: group.ids
          })
        } catch {
          return { ok: false, reason: 'unreachable' } as const
        }
      })
    )
    const ok = settled.flatMap((result) => (result.ok ? [result] : []))
    if (ok.length === settled.length) {
      return {
        ok: true as const,
        results: ok.flatMap((result) => result.results)
      }
    }
    if (ok.length === 0) {
      // Every gateway failed: surface one failure so the dispatcher's transport retry still applies.
      return settled.find((result) => !result.ok) as Exclude<(typeof settled)[number], { ok: true }>
    }
    // One gateway answered and one did not; report the silent one's phones as errors, never as dead.
    const results = settled.flatMap((result, index) =>
      result.ok
        ? result.results
        : groups[index].ids.map((registrationId) => ({
            registrationId,
            status: 'error' as const
          }))
    )
    return { ok: true as const, results }
  }
}

/** Gateway recorded on the stored registration; undefined (default gateway) for unknown ids. */
export function gatewayOfRegistration(
  registry: Pick<DeviceRegistry, 'listDevices'>,
  registrationId: string
): MobilePushGatewayId | undefined {
  for (const device of registry.listDevices()) {
    if (device.pushRegistration?.registrationId === registrationId) {
      return device.pushRegistration.gateway
    }
  }
  return undefined
}

/** A bare client unless a self-hosted gateway is configured; then a router over both. */
export function createPushGateway(options: {
  gatewayUrl: string
  selfHosted?: { gatewayUrl: string; appIds: ReadonlySet<string> } | null
  keypair: E2EEKeypair
  registry: Pick<DeviceRegistry, 'listDevices'>
}): PushGatewayPort {
  const official = new PushGatewayClient({
    gatewayUrl: options.gatewayUrl,
    keypair: options.keypair
  })
  if (!options.selfHosted) {
    return official
  }
  return new PushGatewayRouter({
    official,
    selfHosted: new PushGatewayClient({
      gatewayUrl: options.selfHosted.gatewayUrl,
      keypair: options.keypair
    }),
    selfHostedAppIds: options.selfHosted.appIds,
    gatewayOf: (registrationId) => gatewayOfRegistration(options.registry, registrationId)
  })
}
