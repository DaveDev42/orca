import type {
  AgentRequest,
  AgentRequestsResult
} from '#shared/agent-conversations/agent-control-contracts'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { chatPaneKey } from '#shared/agent-session/view/chat-pane-address'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { RpcContext } from '../../rpc/core'
import {
  requireInstalledStructuredHost,
  requireStructuredAgentAudience
} from '../../rpc/methods/structured-sessions/creation/structured-agent-session-gate'
import { resolveAgentConversation } from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'
import { runningChatOf } from './agent-control-chat'
import { liveTerminalPlaces, terminalAgentStatus } from './agent-control-terminal'
import { chatRequest } from './agent-request-chat'
import { heldApprovalRequest, statusRequest, unnamedRequest } from './agent-request-terminal'

/** `orca agent requests`: the prompts an agent waits on, as far as this host knows them. */
export async function readAgentRequests(ctx: RpcContext, id: string): Promise<AgentRequestsResult> {
  const { runtime } = ctx
  const resolved = await resolveAgentConversation(runtime.parts.host, id)
  const { orcaSessionId, kind } = resolved
  if (kind === 'chat') {
    requireStructuredAgentAudience(ctx, resolved.record.provider)
    const sessionId = runningChatOf(resolved, {
      verb: 'Ask',
      nothingDone: '',
      inGroup: "Read its requests in the group's conversation in Orca."
    })
    const host = await requireInstalledStructuredHost(ctx, sessionId, true)
    const prompts = await openChatPrompts(host, sessionId)
    if (!prompts) {
      throw new AgentConversationRefusal(
        CODES.unavailable,
        `Orca can't read agent ${orcaSessionId}'s requests right now. Try again in a moment.`
      )
    }
    const [status] = agentHookServer.getPublicStatusSnapshotForPane(chatPaneKey(sessionId))
    return { orcaSessionId, kind, state: status?.state ?? null, requests: prompts.map(chatRequest) }
  }
  const places = await liveTerminalPlaces(runtime, orcaSessionId)
  const statuses = places.map((place) => terminalAgentStatus(orcaSessionId, place))
  const requests = await Promise.all(
    places.map(async (place, index): Promise<AgentRequest[]> => {
      const held = runtime.parts.workers.terminalWorkerApprovals.openApprovals(place.paneKey)
      const status = statuses[index]
      if (held.length > 0) {
        return held.map((approval) => heldApprovalRequest(approval, status))
      }
      const reported = status && statusRequest(status)
      if (reported) {
        return [reported]
      }
      // A dialog no hook reports, such as folder trust, is known only from the screen.
      const wait = await runtime.parts.input.getTerminalInteractiveWait(place.handle)
      return wait ? [unnamedRequest(wait)] : []
    })
  )
  return {
    orcaSessionId,
    kind,
    state: statuses.find(Boolean)?.state ?? null,
    requests: requests.flat()
  }
}

/** The chat's open prompts; null while its conversation can't be read. Never starts its agent. */
async function openChatPrompts(
  host: Pick<StructuredAgentSessionHost, 'conversation' | 'currentWork'>,
  sessionId: string
) {
  await host.conversation(sessionId)
  return (await host.currentWork(sessionId))?.actionablePrompts() ?? null
}
