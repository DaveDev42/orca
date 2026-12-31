import type { AgentEventFilter } from '#shared/agent-conversations/events/agent-event-filter'
import {
  decodeAgentEventCursor,
  type AgentEventPositions
} from '#shared/agent-conversations/events/agent-event-cursor'
import type { HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { getOptionalWorktreeSelector } from '../workspace-selection/workspace-selector'
import { agentEventFilter } from './agent-event-filter-flags'
import { agentEventHosts, eventHostClient, type AgentEventHost } from './agent-event-hosts'
import { agentOwnershipReader, type AgentOwnershipReader } from './agent-event-ownership'

/** What `agent events` and `agent watch` both read from their flags. */
export type AgentEventRequest = {
  hosts: readonly AgentEventHost[]
  filter: AgentEventFilter
  owners: AgentOwnershipReader
  positions: AgentEventPositions
}

export async function agentEventRequest({
  flags,
  client,
  cwd
}: Pick<HandlerContext, 'flags' | 'client' | 'cwd'>): Promise<AgentEventRequest> {
  const cursor = getOptionalStringFlag(flags, 'cursor')
  const positions = cursor === undefined ? {} : decodeAgentEventCursor(cursor)
  if (!positions) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--cursor is not one that `orca agent events` or `orca agent watch` printed.'
    )
  }
  const filter = agentEventFilter(flags)
  const hosts = await agentEventHosts({ flags, client }, Object.keys(positions))
  if (flags.has('worktree')) {
    const [host, ...others] = hosts
    if (!host || others.length > 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--worktree names one workspace on one host. With several hosts, use --project or --path.'
      )
    }
    filter.worktreeIds = await worktreeIds(flags, cwd, eventHostClient(host.environmentId))
  }
  return { hosts, filter, owners: await agentOwnershipReader(filter, localEventClient), positions }
}

export const localEventClient = () => eventHostClient(null)

export async function worktreeIds(
  flags: Map<string, string | boolean>,
  cwd: string,
  client: HandlerContext['client']
): Promise<string[] | undefined> {
  const worktree = await getOptionalWorktreeSelector(flags, 'worktree', cwd, client)
  if (!worktree) {
    return undefined
  }
  const shown = await client.call('worktree.show', { worktree, matchFolderWorkspaces: true })
  return [shown.result.worktree.id]
}
