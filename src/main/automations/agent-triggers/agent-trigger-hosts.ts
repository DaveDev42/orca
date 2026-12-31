// Reading a host's session events: this computer's from its own record, a paired server's over its
// connection, without waking a stopped WSL host or keeping one awake.
import {
  EVENT_WAIT_CLIENT_GRACE_MS,
  type AgentEventsResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  ownListedAgents,
  type AgentEventListing
} from '#shared/agent-conversations/events/agent-event-listing'
import type { AgentListResult } from '#shared/agent-conversations/agent-conversation-contracts'
import { RemoteRuntimeClientError } from '#shared/remote-runtime/remote-runtime-client-error'
import { listAgentConversations } from '../../runtime/agent-conversations/agent-conversation-list'
import { readAgentEvents } from '../../runtime/agent-conversations/events/agent-events-read'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

type EventsRequest = { after?: AgentEventsResult['position']; limit: number; waitMs?: number }

export type AgentTriggerHostReads = {
  events(request: EventsRequest, signal: AbortSignal): Promise<AgentEventsResult>
  agents(signal: AbortSignal): Promise<AgentEventListing>
}

const CALL_TIMEOUT_MS = 15_000

export function agentTriggerHostReads(
  runtime: OrcaRuntimeService,
  userDataPath: string,
  environmentId: string | null
): AgentTriggerHostReads {
  if (environmentId === null) {
    return {
      events: (request, signal) => readAgentEvents(runtime, request, signal),
      agents: async () => ownListedAgents(await listAgentConversations(runtime))
    }
  }
  const call = async (method: string, params: object, waitMs: number, signal: AbortSignal) => {
    const { callRuntimeEnvironment } =
      await import('../../runtime/environments/requests/runtime-environment-transport-routing')
    const response = await callRuntimeEnvironment(
      userDataPath,
      environmentId,
      method,
      params,
      CALL_TIMEOUT_MS,
      undefined,
      undefined,
      {
        signal,
        background: true,
        responseTimeoutMs: waitMs + EVENT_WAIT_CLIENT_GRACE_MS,
        preparation: { wslStart: 'never', background: true }
      }
    )
    if (!response.ok) {
      throw new RemoteRuntimeClientError(response.error.code, response.error.message)
    }
    return response.result
  }
  return {
    events: async (request, signal) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: agent.events answers AgentEventsResult; a host without it refuses the method.
      (await call('agent.events', request, request.waitMs ?? 0, signal)) as AgentEventsResult,
    agents: async (signal) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: agent.list answers AgentListResult on every host that has agent.events.
      ownListedAgents((await call('agent.list', {}, 0, signal)) as AgentListResult)
  }
}
