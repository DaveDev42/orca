import { HOSTS_BEFORE } from '#shared/older-versions/hosts-before'
import type { RuntimeRpcSuccess } from '#shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { RpcSendParams } from '#shared/rpc-contract/rpc-send-params'
import type {
  AgentCloseResult,
  AgentStopResult
} from '#shared/agent-conversations/agent-control-contracts'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { normalizeAgentReference } from '../tab-reference/copied-tab-reference'
import { callerSessionIds } from './agent-event-filter-flags'
import { agentEventHosts } from './agent-event-hosts'
import { formatAgentRequests } from './agent-requests-output'
import { agentMethodMissing, environmentFlag } from './agent-send-wait'

type ControlMethod = 'agent.requests' | 'agent.stop' | 'agent.close'

/** `orca agent requests`, `stop` and `close`: what an agent waits on, and ending its turn or session. */
export const AGENT_CONTROL_HANDLERS: Record<string, CommandHandler> = {
  'agent requests': async (context) => {
    const response = await callControl(context, 'agent.requests', { id: agentId(context) })
    printResult(response, context.json, formatAgentRequests)
  },
  'agent stop': async (context) => {
    const response = await callControl(context, 'agent.stop', {
      id: agentId(context),
      callerIds: callerSessionIds(),
      ...(context.flags.get('dismiss-request') === true ? { dismissRequest: true } : {})
    })
    printResult(response, context.json, (result) => formatAgentStop(result, onServer(context)))
  },
  'agent close': async (context) => {
    const response = await callControl(context, 'agent.close', {
      id: agentId(context),
      callerIds: callerSessionIds(),
      ...(context.flags.get('force') === true ? { force: true } : {})
    })
    printResult(response, context.json, (result) => formatAgentClose(result, onServer(context)))
  }
}

const onServer = ({ flags, client }: HandlerContext): string => environmentFlag(flags, client)

function agentId({ flags }: HandlerContext): string {
  return normalizeAgentReference(getRequiredStringFlag(flags, 'id'))
}

async function callControl<Method extends ControlMethod>(
  context: HandlerContext,
  method: Method,
  params: RpcSendParams<Method>
): Promise<RuntimeRpcSuccess<RpcResultByMethod[Method]>>
async function callControl(
  context: HandlerContext,
  method: ControlMethod,
  params: unknown
): Promise<RuntimeRpcSuccess<unknown>> {
  const { client } = context
  // The switch a person sets for a saved server covers its sessions' control as well as their events.
  await agentEventHosts(context)
  return client.call<unknown>(method, params).catch((error: unknown) => {
    throw agentMethodMissing(
      error,
      client,
      method.slice('agent.'.length),
      ' Nothing was changed.',
      HOSTS_BEFORE.v1_4_330
    )
  })
}

function formatAgentStop(result: AgentStopResult, server: string): string {
  const id = `${ORCA_SESSION_ADDRESS_PREFIX}${result.orcaSessionId}`
  switch (result.status) {
    case 'not_running':
      return `Nothing to stop: ${id} has no turn running.`
    case 'interrupt_sent':
      return `Typed ${result.key ?? 'its stop key'} into the terminal of ${id}. Check that its turn ended with \`orca agent show ${id}${server}\`. The terminal keeps no record of who stopped it.`
    case 'stopped':
      return `Stopped the running turn of ${id}${result.dismissedRequests ? ' and dismissed its open request' : ''}.${noteLine(result)}`
  }
}

function formatAgentClose(result: AgentCloseResult, server: string): string {
  const id = `${ORCA_SESSION_ADDRESS_PREFIX}${result.orcaSessionId}`
  switch (result.status) {
    case 'already_closed':
      return `${id} is already closed.`
    case 'not_running':
      return `Nothing to close: ${id} is asleep or has exited. Its tab was left as it is.`
    case 'tab_closed':
      return `${id} is a bot's own chat: it has no tab open now, and its agent keeps working; \`orca bot chats close\` ends a side chat.`
    case 'closed':
      return result.kind === 'chat'
        ? `Closed ${id}. Its conversation is kept: read it with \`orca agent read ${id}${server}\`, or reopen it from Orca's history.${noteLine(result)}`
        : `Closed the terminal of ${id}. The agent's own transcript stays on disk, but this ID no longer finds it.`
  }
}

function noteLine({ noted }: { noted: boolean }): string {
  return noted ? '' : " Orca couldn't write who did it into the chat."
}
