import { defineMethod } from '../../core'
import { defineLayoutWriteMethod } from '../../layout-write-method'
import {
  AgentChangesParams,
  AgentCloseParams,
  AgentEventsParams,
  AgentListParams,
  AgentOwnersParams,
  AgentReadParams,
  AgentRequestsParams,
  AgentSendParams,
  AgentShowParams,
  AgentStopParams,
  AgentWaitParams
} from '../../../../../shared/rpc-contract/agent-conversation-params'
import type {
  AgentChangesResult,
  AgentListResult,
  AgentReadResult,
  AgentSendResult,
  AgentShowResult,
  AgentWaitResult
} from '../../../../../shared/agent-conversations/agent-conversation-contracts'
import type {
  AgentEventsResult,
  AgentOwnersResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import type {
  AgentCloseResult,
  AgentRequestsResult,
  AgentStopResult
} from '#shared/agent-conversations/agent-control-contracts'
import { closeAgentConversation } from '../../../agent-conversations/control/agent-conversation-close'
import { stopAgentConversation } from '../../../agent-conversations/control/agent-conversation-stop'
import { readAgentRequests } from '../../../agent-conversations/control/agent-requests'
import { agentOwners } from '../../../agent-conversations/events/agent-event-owners'
import { readAgentEvents } from '../../../agent-conversations/events/agent-events-read'
import {
  agentConversationPlaces,
  listAgentConversations
} from '../../../agent-conversations/agent-conversation-list'
import { resolveAgentConversation } from '../../../agent-conversations/agent-conversation-address'
import { readAgentConversation } from '../../../agent-conversations/agent-conversation-read'
import { sendToAgentConversation } from '../../../agent-conversations/agent-conversation-send'
import { waitForAgentStatusChange } from '../../../agent-conversations/agent-status-changes'
import { waitForAgentSend } from '../../../agent-conversations/agent-conversation-wait'
import { MEMBER_FILTERED } from '../../callers/rpc-method-callers'

/** `orca agent list/watch/events/show/read/requests/send/wait/stop/close`: agents by their Orca session
 *  ID. Only `send`, `stop` and `close` change one; none of them answers a prompt or wakes an agent. */
export const AGENT_CONVERSATION_METHODS = [
  defineMethod({
    name: 'agent.list',
    permission: 'workspace',
    share: 'not-shared',
    // Agent ids, chat records and transcripts live on the host that runs the agent.
    callers: { phone: 'execution-host', teammate: MEMBER_FILTERED },
    params: AgentListParams,
    handler: async (params, { runtime }): Promise<AgentListResult> =>
      listAgentConversations(runtime, params)
  }),
  defineMethod({
    name: 'agent.events',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentEventsParams,
    handler: async (params, { runtime, signal }): Promise<AgentEventsResult> =>
      readAgentEvents(runtime, params, signal)
  }),
  defineMethod({
    name: 'agent.owners',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentOwnersParams,
    handler: async (params, { runtime }): Promise<AgentOwnersResult> =>
      agentOwners(runtime, params.sessions)
  }),
  defineMethod({
    name: 'agent.changes',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentChangesParams,
    handler: async (params, { runtime, signal }): Promise<AgentChangesResult> =>
      waitForAgentStatusChange(runtime, params, signal)
  }),
  defineMethod({
    name: 'agent.show',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentShowParams,
    handler: async (params, { runtime }): Promise<AgentShowResult> => {
      const resolved = await resolveAgentConversation(runtime.parts.host, params.id)
      return {
        orcaSessionId: resolved.orcaSessionId,
        kind: resolved.kind,
        places: await agentConversationPlaces(runtime, resolved)
      }
    }
  }),
  defineMethod({
    name: 'agent.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentReadParams,
    handler: async (params, ctx): Promise<AgentReadResult> =>
      readAgentConversation(
        ctx,
        await resolveAgentConversation(ctx.runtime.parts.host, params.id),
        params
      )
  }),
  defineMethod({
    name: 'agent.send',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentSendParams,
    handler: async (params, ctx): Promise<AgentSendResult> => sendToAgentConversation(ctx, params)
  }),
  defineMethod({
    name: 'agent.wait',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentWaitParams,
    handler: async (params, ctx): Promise<AgentWaitResult> => waitForAgentSend(ctx, params)
  }),
  defineMethod({
    name: 'agent.requests',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentRequestsParams,
    handler: async (params, ctx): Promise<AgentRequestsResult> => readAgentRequests(ctx, params.id)
  }),
  defineMethod({
    name: 'agent.stop',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentStopParams,
    handler: async (params, ctx): Promise<AgentStopResult> => stopAgentConversation(ctx, params)
  }),
  defineLayoutWriteMethod({
    name: 'agent.close',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentCloseParams,
    handler: async (params, ctx): Promise<AgentCloseResult> => closeAgentConversation(ctx, params)
  })
]
