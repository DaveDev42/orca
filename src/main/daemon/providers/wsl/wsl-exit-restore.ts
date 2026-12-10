import { classifyWslBridgeExit as classifyBridgeExit } from './daemon-wsl-bridge-exit'
import { noteWslHostLossForAgentRestore } from '../../../agent-restore/wsl-host-return-notifier'

export { WSL_DISTRO_LOSS_EXIT_CODE } from './daemon-wsl-bridge-exit'

/**
 * Fork: the bridge-exit verdict, and a distro found lost or rebooted is watched so its open agent
 * tabs resume when it comes back (agent restore).
 */
export async function classifyWslBridgeExit(
  ...args: Parameters<typeof classifyBridgeExit>
): ReturnType<typeof classifyBridgeExit> {
  const verdict = await classifyBridgeExit(...args)
  if (verdict === 'lost' || verdict === 'rebooted') {
    noteWslHostLossForAgentRestore(args[0])
  }
  return verdict
}
