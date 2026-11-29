import process from 'node:process'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { DesktopPushService } from '../../runtime/push/desktop-push-service'
import { resolvePushGatewayRouting } from '../../runtime/push/push-gateway-origin'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'

/** Phones register push tokens with this host; the service stops when orcad quits. */
export function startOrcadDesktopPushService(
  runtime: OrcaRuntimeService,
  runtimeRpc: OrcaRuntimeRpcServer
): void {
  const routing = resolvePushGatewayRouting(process.env, getAppEnvironment().isPackaged())
  const pushService = DesktopPushService.create({
    runtime,
    runtimeRpc,
    gatewayUrl: routing.officialOrigin,
    selfHosted: routing.selfHosted
      ? {
          gatewayUrl: routing.selfHosted.origin,
          appIds: routing.selfHosted.appIds
        }
      : null
  })
  pushService?.start()
  getAppEnvironment().onWillQuit(() => pushService?.stop())
}
