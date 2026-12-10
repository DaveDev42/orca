import {
  checkWslPaneDistro,
  classifyWslPaneExit as classifyUpstreamPaneExit,
  type WslPaneExitVerdict
} from './daemon-wsl-pane-exit'
import { isHostShuttingDown } from '../../../host/host-shutdown-state'
import { isSystemSessionEnding } from '../../../host/system-session-ending'
import { noteWslHostLossForAgentRestore } from '../../../agent-restore/wsl-host-return-notifier'

export { WSL_DISTRO_LOSS_EXIT_CODE } from './daemon-wsl-pane-exit'

// A shutdown that something revives at once (a vhdx compact's `wsl --shutdown`, with the terminal
// host or another app calling wsl.exe again) leaves `wsl --list --running` unanswered for longer
// than the upstream check's 10 s: keep asking until this long after the exit.
const UNAVAILABLE_RECHECK_UNTIL_MS = 60_000
const UNAVAILABLE_RECHECK_GAP_MS = 3_000

type Classify = typeof classifyUpstreamPaneExit

/**
 * Fork: the bridge-exit verdict, and a distro found lost or rebooted is watched so its open agent
 * tabs resume when it comes back (agent restore).
 *
 * Upstream reads the boot id only after a user act woke the distro, so a shutdown that the terminal
 * host or another app revived within seconds reads as 'running', and one that left wsl.exe
 * unanswered reads as 'unavailable': both closed every agent tab of the distro as an ordinary exit
 * (2026-12-16, five `wsl --shutdown`s of a vhdx compact). Here an unanswered check is asked again
 * for up to a minute, and a distro the list still names has its boot id compared with the pane's
 * spawn. The read goes through the boot identity's own gate, a fresh running list past any stop's
 * confirm window, so it execs only into a distro that is already up, never one that is stopped.
 */
export async function classifyWslPaneExit(...args: Parameters<Classify>): ReturnType<Classify> {
  const verdict = await classifyWithRebootCheck(...args)
  if (verdict === 'lost' || verdict === 'rebooted') {
    noteWslHostLossForAgentRestore(args[0])
  }
  return verdict
}

export async function classifyWithRebootCheck(...args: Parameters<Classify>): ReturnType<Classify> {
  const [distro, exitAt, readRunning, rebootedSinceSpawn] = args
  let verdict: WslPaneExitVerdict | 'rebooted' = await classifyUpstreamPaneExit(...args)
  // Once Windows or Orca itself is going down there is no return to wait for: the caller keeps the tab.
  while (
    verdict === 'unavailable' &&
    !isHostShuttingDown() &&
    !isSystemSessionEnding() &&
    performance.now() - exitAt + UNAVAILABLE_RECHECK_GAP_MS < UNAVAILABLE_RECHECK_UNTIL_MS
  ) {
    await new Promise((resolve) => setTimeout(resolve, UNAVAILABLE_RECHECK_GAP_MS))
    verdict = await checkWslPaneDistro(distro, exitAt, readRunning)
  }
  if (verdict !== 'running') {
    return verdict
  }
  return (await rebootedSinceSpawn()) ? 'rebooted' : 'running'
}
