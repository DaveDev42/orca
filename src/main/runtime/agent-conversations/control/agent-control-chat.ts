import { chatMoveNotice } from '#shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { resolveLineageRunningSession } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { ResolvedAgentConversation } from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'

/** How a command words the refusals of a chat it can't reach. */
export type ChatRefusalWords = {
  /** "Send to it", before "there, or add --environment". */
  verb: string
  nothingDone: string
  inGroup: string
}

/** The session that runs the conversation now on this host, or why no command here may reach it. */
export function runningChatOf(
  { orcaSessionId, record, store }: Extract<ResolvedAgentConversation, { kind: 'chat' }>,
  { verb, nothingDone, inGroup }: ChatRefusalWords
): string {
  const refused = (message: string) =>
    new AgentConversationRefusal(CODES.unavailable, `${message} ${nothingDone}`)
  const running = resolveLineageRunningSession(store, record.sessionId)
  if (running.kind === 'other-host') {
    throw refused(
      `Agent ${orcaSessionId} runs on another host. ${verb} there, or add \`--environment <host>\`.`
    )
  }
  if (running.kind === 'unverifiable') {
    throw refused(
      `Orca can't verify agent ${orcaSessionId}'s current conversation after /clear. Open the agent in Orca and try again.`
    )
  }
  if (running.record.chatMove) {
    throw refused(chatMoveNotice(running.record.chatMove))
  }
  if (running.sessionId.startsWith('bot-group-')) {
    // As the chat's own send refuses: a group member speaks through its room, for its audience.
    throw refused(`Agent ${orcaSessionId} belongs to a bot group. ${inGroup}`)
  }
  return running.sessionId
}
