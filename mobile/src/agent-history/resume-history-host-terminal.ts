import {
  resumeAiVaultSessionInTerminal,
  type MobileAiVaultResumeLaunch
} from './ai-vault-resume-launch'
import { updateSessionViewOverride } from '../storage/session-view-preferences'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import type { MobileReviewTerminalTab } from '../source-control/review/terminal-delivery/review-terminal-reply-schema'

/**
 * History's terminal resume opens what the desktop's own resume of the row opens: the host gets no
 * view from this phone, so it makes a plain terminal, and the phone records that terminal view for
 * the tab so its own chat default does not show it as a chat.
 */
export async function resumeHistorySessionInHostTerminal(args: {
  client: UnvalidatedRpcRequestPort
  hostId: string
  worktreeId: string
  launch: MobileAiVaultResumeLaunch & {
    clientMutationId?: string
    hostCapabilities?: readonly string[]
  }
  assertCurrentOwner?: () => void
}): Promise<MobileReviewTerminalTab> {
  const resumed = await resumeAiVaultSessionInTerminal(
    args.client,
    args.worktreeId,
    args.launch,
    args.assertCurrentOwner
  )
  // Awaited so the session screen opened next reads it; a failed write leaves the phone default.
  await updateSessionViewOverride(args.hostId, args.worktreeId, resumed.id, 'terminal').catch(
    () => undefined
  )
  return resumed
}
