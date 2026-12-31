import { LOCAL_EXECUTION_HOST_ID } from '../../execution-host/execution-host'
import { splitWorktreeIdForFilesystem } from '../../worktree/id'
import type { AgentConversationRow, AgentListResult } from '../agent-conversation-contracts'
import type { AgentEventAgent } from './agent-event-contracts'

export type AgentEventListing = { agents: AgentEventAgent[]; truncated: boolean }

/** The agents a host runs itself; one it reaches over SSH belongs to that machine. */
export function ownListedAgents(list: AgentListResult): AgentEventListing {
  return {
    agents: list.agents
      .filter(({ hostId }) => hostId === undefined || hostId === LOCAL_EXECUTION_HOST_ID)
      .map((row) => withWorkspacePath(eventAgent(row))),
    truncated: list.truncated
  }
}

function eventAgent({
  lastAssistantMessage: _lastReply,
  hostId: _itsOwn,
  ...row
}: AgentConversationRow): AgentEventAgent {
  return row
}

/** Old hosts leave out the folder, which a worktree's ID also holds. */
export function withWorkspacePath<Row extends AgentEventAgent>(row: Row): Row {
  const path = row.path ?? splitWorktreeIdForFilesystem(row.worktreeId)?.worktreePath
  return path === undefined || row.path !== undefined ? row : { ...row, path }
}
