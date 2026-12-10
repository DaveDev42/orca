import { createKeyCommandRegistry } from '../../../hardware-keyboard/key-command-registry'
import { createPageChatDismissZoneClaims } from '../page-geometry/bridge-chat-dismiss-zone'
import { createPageConnectorReturnClaims } from '../page-lifecycle/bridge-connector-return'
import type { BridgeClientNotifications } from './bridge-client-notifications'

/** Fork: the page's whole-state claims in one place, so the bridge client stays within its line budget. */
export function createBridgeClientPageClaims(notifications: BridgeClientNotifications) {
  const connectorReturns = createPageConnectorReturnClaims(notifications.notifyConnectorReturnClaim)
  const dismissZone = createPageChatDismissZoneClaims(notifications.notifyChatDismissZone)
  const keyCommands = createKeyCommandRegistry(notifications.notifyKeyCommandsClaim)
  return {
    connectorReturns,
    dismissZone,
    keyCommands,
    reassert: () => {
      connectorReturns.reassert()
      dismissZone.reassert()
      keyCommands.reassert()
    },
    clear: () => {
      connectorReturns.clear()
      dismissZone.clear()
    }
  }
}
