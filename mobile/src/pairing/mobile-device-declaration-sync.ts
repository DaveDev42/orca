import { declareMobileDevice } from './mobile-device-identity'
import { subscribeMobileDeviceName } from './mobile-device-name-preference'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import type { ConnectionState } from '../transport/connection/connection-state'

/**
 * Fork: labels this phone on a host once per connection, so earlier pairings get named without
 * re-pairing, and again when the name is changed in Settings while connected. Hosts without the
 * method refuse it and keep their row's name.
 */
export function createMobileDeviceDeclarationSync(
  client: UnvalidatedRpcRequestPort,
  declare: typeof declareMobileDevice = declareMobileDevice
): { sync: (next: ConnectionState) => void; dispose: () => void } {
  let declared = false
  let stopNameWatch: (() => void) | null = null
  const send = (): void => {
    void declare(client).catch(() => {})
  }
  const dispose = (): void => {
    stopNameWatch?.()
    stopNameWatch = null
  }
  return {
    sync: (next) => {
      if (next !== 'connected') {
        declared = false
        dispose()
        return
      }
      if (!declared) {
        declared = true
        send()
        stopNameWatch ??= subscribeMobileDeviceName(send)
      }
    },
    dispose
  }
}
