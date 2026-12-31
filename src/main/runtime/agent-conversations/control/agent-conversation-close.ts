import type { AgentCloseResult } from '#shared/agent-conversations/agent-control-contracts'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { chatPaneKey } from '#shared/agent-session/view/chat-pane-address'
import { runsForBot } from '../../../bots/chats/bot-session-tabs'
import { callerTabPerson } from '../../../bots/team-share/teammate-rules'
import {
  captureStructuredSessionSurface,
  retireCapturedStructuredSessionSurface,
  retireClosedChatTabs
} from '../../agent-session/lifecycle/structured-agent-session-close'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { sessionTabPlaceCheck } from '../../orchestration/mailbox/routing/structured-session-mail-address'
import type { RpcContext } from '../../rpc/core'
import {
  requireInstalledStructuredHost,
  requireStructuredAgentAudience
} from '../../rpc/methods/structured-sessions/creation/structured-agent-session-gate'
import { withTerminalCloseAttribution } from '../../rpc/terminal/terminal-close-attribution'
import {
  resolveAgentConversation,
  type ResolvedAgentConversation
} from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'
import { callingAgentIds, noteInChat, refuseOwnSession } from './agent-control-caller'
import { runningChatOf } from './agent-control-chat'
import { runningTerminalPlace, terminalAgentStatus, waitsForPerson } from './agent-control-terminal'

const NOTHING_CLOSED = 'Nothing was closed.'

type CloseRequest = { id: string; force?: boolean; callerIds?: string[] }

/** `orca agent close`: closes the session as closing its tab does. The conversation is kept. */
export async function closeAgentConversation(
  ctx: RpcContext,
  { id, force, callerIds }: CloseRequest
): Promise<AgentCloseResult> {
  const resolved = await resolveAgentConversation(ctx.runtime.parts.host, id)
  const callers = callingAgentIds(ctx, callerIds, resolved.kind === 'chat' ? resolved.store : null)
  refuseOwnSession(resolved, callers, 'close')
  return resolved.kind === 'chat'
    ? closeChat(ctx, resolved, callers, force === true)
    : closeTerminalAgent(ctx, resolved, force === true)
}

async function closeChat(
  ctx: RpcContext,
  resolved: Extract<ResolvedAgentConversation, { kind: 'chat' }>,
  callers: readonly string[],
  force: boolean
): Promise<AgentCloseResult> {
  const { runtime } = ctx
  const { orcaSessionId, kind, store } = resolved
  requireStructuredAgentAudience(ctx, resolved.record.provider)
  const sessionId = runningChatOf(resolved, {
    verb: 'Close it',
    nothingDone: NOTHING_CLOSED,
    inGroup: 'Remove it from the group in Orca.'
  })
  const host = await requireInstalledStructuredHost(ctx, sessionId)
  const place = sessionTabPlaceCheck(store)
  const forBot = runsForBot(runtime.parts.bots.records, sessionId)
  // A message can wake a closed chat with no tab: its agent then runs and is still there to close.
  if (place(sessionId) === 'closed' && !host.reads.agentRunning(sessionId)) {
    return { orcaSessionId, kind, status: 'already_closed', noted: false }
  }
  if (forBot && place(sessionId) !== 'tab') {
    return { orcaSessionId, kind, status: 'tab_closed', noted: false }
  }
  refuseWorker(runtime, orcaSessionId, [sessionId, orcaSessionId].map(chatPaneKey))
  const surface = captureStructuredSessionSurface(host, sessionId, runtime)
  if (forBot) {
    // As closing its tab does: a bot's thread or run keeps working and waits in the bot's Activity.
    const { hostList } = await runtime.parts.tabClose.closeChatTabs({
      people: [callerTabPerson(ctx.callerScope)],
      sessionId
    })
    if (hostList) {
      await retireCapturedStructuredSessionSurface(host, sessionId, surface, runtime, true)
    }
    return { orcaSessionId, kind, status: 'tab_closed', noted: false }
  }
  let refusal: AgentConversationRefusal | null = null
  const closing = host.close(sessionId, 'user-close', {
    // The last word on the session's lane, so nothing can start between the check and the close.
    admit: (work) => {
      const status = host.readStatusSummary(sessionId)
      const waits = status?.status === 'attention' || status?.awaitsAnswer === true
      refusal =
        work.sessionId !== sessionId
          ? unknownWork(orcaSessionId)
          : force || (work.state === 'idle' && !waits)
            ? null
            : work.state === 'unknown' && !waits
              ? unknownWork(orcaSessionId)
              : busy(orcaSessionId, waits)
      return refusal === null
    }
  })
  // A close that isn't admitted rejects with its own words; ours say what to do.
  await closing.catch((error: unknown) => {
    throw refusal ?? error
  })
  await retireClosedChatTabs(host, sessionId, surface, runtime)
  const noted = await noteInChat(host, sessionId, callers, 'close', 'closed this chat')
  if (place(sessionId) !== 'closed') {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Agent ${orcaSessionId} was stopped, but its chat is open again: a message may have come in while it closed.`
    )
  }
  return { orcaSessionId, kind, status: 'closed', noted }
}

async function closeTerminalAgent(
  ctx: RpcContext,
  { orcaSessionId, kind }: Extract<ResolvedAgentConversation, { kind: 'terminal' }>,
  force: boolean
): Promise<AgentCloseResult> {
  const { runtime } = ctx
  const place = await runningTerminalPlace(runtime, orcaSessionId, NOTHING_CLOSED)
  if (!place) {
    return { orcaSessionId, kind, status: 'not_running', noted: false }
  }
  refuseWorker(runtime, orcaSessionId, [place.paneKey])
  const status = terminalAgentStatus(orcaSessionId, place)
  if (!force && status?.state !== 'done') {
    throw status ? busy(orcaSessionId, waitsForPerson(status)) : unknownWork(orcaSessionId)
  }
  await withTerminalCloseAttribution('terminal.close', ctx, 'terminal', place.handle, () =>
    runtime.parts.tabClose.closeTerminal(place.handle)
  )
  return { orcaSessionId, kind, status: 'closed', noted: false }
}

/** Closing a worker mid-Dispatch would leave its coordinator waiting for a report. Asks the record,
 *  which knows a Dispatch from before its brief is typed. */
function refuseWorker(
  { parts: { orchestration } }: OrcaRuntimeService,
  orcaSessionId: string,
  paneKeys: readonly string[]
): void {
  const db = orchestration.openedDb
  for (const paneKey of new Set(paneKeys)) {
    const dispatchId =
      db?.dispatchLookup.getActiveDispatchForPane(paneKey)?.id ??
      db?.remoteStops.findActiveRemoteAttachmentForPane(paneKey)?.dispatch_id
    if (dispatchId) {
      throw new AgentConversationRefusal(
        CODES.worker,
        `Agent ${orcaSessionId} is a worker on Dispatch ${dispatchId}, which is not finished. End it with \`orca orchestration worker-stop --dispatch ${dispatchId}\`, which also tells its coordinator; \`orca orchestration worker-release\` closes a finished one. ${NOTHING_CLOSED}`
      )
    }
  }
}

function busy(orcaSessionId: string, waits: boolean): AgentConversationRefusal {
  return new AgentConversationRefusal(
    CODES.busy,
    waits
      ? `Agent ${orcaSessionId} waits for an answer, which closing it would dismiss. See the request with \`orca agent requests ${orcaSessionId}\`, or add --force. ${NOTHING_CLOSED}`
      : `Agent ${orcaSessionId} is working or has a message waiting. Add --force to close it anyway. ${NOTHING_CLOSED}`
  )
}

function unknownWork(orcaSessionId: string): AgentConversationRefusal {
  return new AgentConversationRefusal(
    CODES.busy,
    `Orca can't tell whether agent ${orcaSessionId} is working. Try again in a moment, or add --force. ${NOTHING_CLOSED}`
  )
}
