import {
  AGENT_OWNERS_MAX,
  type AgentEventAgent,
  type AgentEventOwnership,
  type AgentOwnersResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  matchesPattern,
  type AgentEventFilter
} from '#shared/agent-conversations/events/agent-event-filter'
import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'

/** Adds the bot and items each session works for, in order. */
export type AgentOwnershipReader = <Agent extends AgentEventAgent>(
  agents: readonly Agent[],
  here: boolean
) => Promise<(Agent & AgentEventOwnership)[]>

/** Reads owners from this computer, where the bots live, and only when the filter asks for them. */
export async function agentOwnershipReader(
  filter: AgentEventFilter,
  local: () => Pick<RuntimeClient, 'call'>
): Promise<AgentOwnershipReader> {
  const { owners, items } = filter
  if (!owners && !items) {
    return async (agents) => [...agents]
  }
  const { bots } = await readOwners(local(), [], false)
  const unknown = owners?.find(
    (owner) =>
      !bots.some(({ id, name }) => matchesPattern(owner, name) || matchesPattern(owner, id))
  )
  if (unknown !== undefined) {
    throw new RuntimeClientError(
      'invalid_argument',
      `No bot on this computer is named "${unknown}". \`orca bot list\` shows them.`
    )
  }
  return async (agents, here) => {
    const owned: ((typeof agents)[number] & AgentEventOwnership)[] = []
    for (let from = 0; from < agents.length; from += AGENT_OWNERS_MAX) {
      const page = agents.slice(from, from + AGENT_OWNERS_MAX)
      const { sessions } = await readOwners(local(), page, here)
      owned.push(...page.map((agent, index) => ({ ...agent, ...sessions[index] })))
    }
    return owned
  }
}

async function readOwners(
  client: Pick<RuntimeClient, 'call'>,
  agents: readonly AgentEventAgent[],
  here: boolean
): Promise<AgentOwnersResult> {
  const sessions = agents.map(({ paneKey, dispatchId }) => ({
    here,
    paneKey,
    ...(dispatchId ? { dispatchId } : {})
  }))
  try {
    return (await client.call('agent.owners', { sessions })).result
  } catch (error) {
    if (isMethodMissing(error, HOSTS_BEFORE.v1_4_330)) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        '--owner and --item need a newer Orca on this computer, where the bots live. Restart or update it.'
      )
    }
    throw error
  }
}
