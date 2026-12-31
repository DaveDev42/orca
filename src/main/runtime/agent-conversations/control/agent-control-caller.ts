import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '#shared/agent-session/journal/agent-session-turn-notice'
import { chatPaneKeySessionId } from '#shared/agent-session/view/chat-pane-address'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import { isOrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { writeStructuredAgentSessionOrcaNote } from '../../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { canonicalOrcaSessionId } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { AgentSessionRecordReader } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { mintAgentSessionOperationId } from '../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { RpcContext } from '../../rpc/core'
import type { ResolvedAgentConversation } from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'

/** The Orca session IDs a calling agent goes by: its chat's, or that of the agent in its pane. */
export function callingAgentIds(
  ctx: Pick<RpcContext, 'orchestrationCompatibilityEvidence'>,
  callerIds: readonly string[] = [],
  store: AgentSessionRecordReader | null = null
): string[] {
  const named = [
    ...callerIds,
    ctx.orchestrationCompatibilityEvidence?.agentSessionId,
    ctx.orchestrationCompatibilityEvidence?.paneKey
  ].flatMap((id) => {
    if (!id) {
      return []
    }
    const chat = chatPaneKeySessionId(id) ?? id
    return isOrcaSessionId(chat)
      ? [canonicalOrcaSessionId(chat, store)]
      : agentHookServer
          .getPublicStatusSnapshotForPane(id)
          .flatMap(({ orcaSessionId }) => (orcaSessionId ? [orcaSessionId] : []))
  })
  return [...new Set(named)]
}

/** An agent that stops or closes itself would lose its own reply. */
export function refuseOwnSession(
  { orcaSessionId }: ResolvedAgentConversation,
  callers: readonly string[],
  command: 'stop' | 'close'
): void {
  if (callers.includes(orcaSessionId)) {
    throw new AgentConversationRefusal(
      CODES.ownSession,
      `Agent ${orcaSessionId} is this session itself, and \`orca agent ${command}\` works only on another one. Nothing was changed.`
    )
  }
}

/** Shows in the chat who changed it. False when it could not be written; the change stands. */
export async function noteInChat(
  host: Pick<StructuredAgentSessionHost, 'deps' | 'conversation'>,
  sessionId: string,
  callers: readonly string[],
  command: 'stop' | 'close',
  what: string
): Promise<boolean> {
  const who = callers[0] ? `Agent ${ORCA_SESSION_ADDRESS_PREFIX}${callers[0]}` : 'Someone'
  return writeStructuredAgentSessionOrcaNote(
    host,
    sessionId,
    `agent-${command}:${mintAgentSessionOperationId(Date.now())}`,
    {
      kind: 'status',
      text: `${who} ${what} with \`orca agent ${command}\`.`,
      tone: 'notice',
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
    }
  ).then(
    () => true,
    (error: unknown) => {
      console.warn(`[agent-control] could not note a ${command} in its chat`, error)
      return false
    }
  )
}
