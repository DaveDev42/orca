import type { AgentStopResult } from '#shared/agent-conversations/agent-control-contracts'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { structuredAgentSessionPayloadFingerprint } from '#shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { agentTurnStopWrite } from '#shared/terminal/input/agent-smart-keys'
import { mintAgentSessionOperationId } from '../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { RpcContext } from '../../rpc/core'
import {
  requireInstalledStructuredHost,
  requireStructuredAgentAudience,
  structuredCallerFor
} from '../../rpc/methods/structured-sessions/creation/structured-agent-session-gate'
import {
  resolveAgentConversation,
  type ResolvedAgentConversation
} from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'
import { callingAgentIds, noteInChat, refuseOwnSession } from './agent-control-caller'
import { runningChatOf } from './agent-control-chat'
import { runningTerminalPlace, terminalAgentStatus, waitsForPerson } from './agent-control-terminal'

const NOTHING_STOPPED = 'Nothing was stopped.'

/** Per pane, the agent's last report when Orca typed Ctrl+C: many agents never report the stop itself. */
const interruptedAt = new Map<string, number>()

type StopRequest = { id: string; dismissRequest?: boolean; callerIds?: string[] }

/** `orca agent stop`: ends the running turn, as Stop in a chat or the agent's stop key in a terminal does. */
export async function stopAgentConversation(
  ctx: RpcContext,
  { id, dismissRequest, callerIds }: StopRequest
): Promise<AgentStopResult> {
  const resolved = await resolveAgentConversation(ctx.runtime.parts.host, id)
  const callers = callingAgentIds(ctx, callerIds, resolved.kind === 'chat' ? resolved.store : null)
  refuseOwnSession(resolved, callers, 'stop')
  return resolved.kind === 'chat'
    ? stopChat(ctx, resolved, callers, dismissRequest === true)
    : interruptTerminal(ctx, resolved)
}

async function stopChat(
  ctx: RpcContext,
  resolved: Extract<ResolvedAgentConversation, { kind: 'chat' }>,
  callers: readonly string[],
  dismissRequest: boolean
): Promise<AgentStopResult> {
  const { orcaSessionId, kind } = resolved
  requireStructuredAgentAudience(ctx, resolved.record.provider)
  const sessionId = runningChatOf(resolved, {
    verb: 'Stop it',
    nothingDone: NOTHING_STOPPED,
    inGroup: "Stop it in the group's conversation in Orca."
  })
  const host = await requireInstalledStructuredHost(ctx, sessionId)
  let open: readonly string[] = []
  const stopped = await host.mutations.cancel(
    structuredCallerFor(ctx),
    {
      envelope: {
        sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.cancel',
          sessionId,
          fields: {}
        })
      }
    },
    {
      sparesListedTasks: true,
      admitOpenPrompts: (itemIds) => {
        open = itemIds
        return dismissRequest
      }
    }
  )
  if (!stopped.ok) {
    throw new AgentConversationRefusal(CODES.unavailable, stopped.refusal.message)
  }
  if (open.length > 0 && !dismissRequest) {
    throw new AgentConversationRefusal(
      CODES.promptOpen,
      `Agent ${orcaSessionId} waits for an answer, and stopping it would dismiss the request. See it with \`orca agent requests ${orcaSessionId}\`, or add --dismiss-request. ${NOTHING_STOPPED}`
    )
  }
  if (!stopped.value.cancelled) {
    return { orcaSessionId, kind, status: 'not_running', noted: false }
  }
  return {
    orcaSessionId,
    kind,
    status: 'stopped',
    ...(open.length > 0 ? { dismissedRequests: [...open] } : {}),
    noted: await noteInChat(
      host,
      sessionId,
      callers,
      'stop',
      open.length > 0 ? 'stopped this turn and dismissed its open request' : 'stopped this turn'
    )
  }
}

async function interruptTerminal(
  ctx: RpcContext,
  { orcaSessionId, kind }: Extract<ResolvedAgentConversation, { kind: 'terminal' }>
): Promise<AgentStopResult> {
  const { runtime } = ctx
  const place = await runningTerminalPlace(runtime, orcaSessionId, NOTHING_STOPPED)
  const working = () => {
    const status = place ? terminalAgentStatus(orcaSessionId, place) : undefined
    if (waitsForPerson(status)) {
      // In a dialog any key is an answer, and a person's to give.
      throw new AgentConversationRefusal(
        CODES.promptOpen,
        `Agent ${orcaSessionId} waits for an answer in its terminal, where the stop key would answer the request itself. See it with \`orca agent requests ${orcaSessionId}\`; a person answers it there. ${NOTHING_STOPPED}`
      )
    }
    return status?.state === 'working'
  }
  if (!place || !working()) {
    return { orcaSessionId, kind, status: 'not_running', noted: false }
  }
  const status = terminalAgentStatus(orcaSessionId, place)
  // Claude and Codex have a stop key that is harmless at rest; Ctrl+C there can quit the agent.
  const stopKey = agentTurnStopWrite(status?.agentType)
  if (!stopKey && status && interruptedAt.get(place.paneKey) === status.receivedAt) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Orca already typed Ctrl+C into the terminal of agent ${orcaSessionId}, which has reported nothing since. A second one could quit the agent. Look at it with \`orca terminal read --terminal ${place.handle}\`.`
    )
  }
  let ended = false
  const sent = await runtime.parts.input
    .sendTerminal(place.handle, stopKey ? { text: stopKey } : { interrupt: true }, {
      inputKind: 'orchestration',
      inputSource: 'programmatic',
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      beforeWrite: () => {
        if (!working()) {
          ended = true
          throw new Error('agent_turn_ended')
        }
      }
    })
    .catch((error: unknown) => {
      if (ended) {
        return null
      }
      throw error
    })
  if (sent && !sent.accepted) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `The terminal of agent ${orcaSessionId} took no input. ${NOTHING_STOPPED}`
    )
  }
  if (!sent) {
    return { orcaSessionId, kind, status: 'not_running', noted: false }
  }
  if (!stopKey && status) {
    interruptedAt.set(place.paneKey, status.receivedAt)
  }
  return {
    orcaSessionId,
    kind,
    status: 'interrupt_sent',
    key: stopKey ? 'Esc' : 'Ctrl+C',
    noted: false
  }
}
