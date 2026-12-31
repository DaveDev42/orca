import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import {
  AGENT_CHANGES_MAX_MS,
  type AgentConversationRow,
  type AgentListResult
} from '#shared/agent-conversations/agent-conversation-contracts'
import type {
  AgentEvent,
  AgentEventAgent
} from '#shared/agent-conversations/events/agent-event-contracts'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import type { RuntimeClient } from '../runtime/client'
import { withWorkspacePath } from './agent-event-filter-flags'

/** The host answers just after its own deadline; a socket lost in sleep is noticed this much later. */
export const EVENT_WAIT_CLIENT_GRACE_MS = 15_000
/** Lets the rows one turn end touches settle into one listing. */
const SETTLE_MS = 300

export type ComparedChange = Pick<AgentEvent, 'kind' | 'previousState' | 'entered' | 'agent'>

type Listing = { agents: AgentEventAgent[]; truncated: boolean }

/** The agents a host runs itself; one it reaches over SSH belongs to that machine. */
export async function listHostAgents(
  client: Pick<RuntimeClient, 'call'>,
  signal?: AbortSignal
): Promise<Listing> {
  const list: AgentListResult = (await client.call('agent.list', {}, { signal })).result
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

/** Follows a host that keeps no record of its events, by comparing its listings. */
export class AgentListComparison {
  private known: Map<string, AgentEventAgent> | null = null
  private cursor: string | undefined

  /** The first listing, or what changed since the last one; null when nothing did. */
  async next(
    client: Pick<RuntimeClient, 'call'>,
    signal: AbortSignal
  ): Promise<{ listing: Listing } | { changes: ComparedChange[] } | null> {
    const { cursor, known } = this
    const changes = (
      await client.call(
        'agent.changes',
        { ...(cursor === undefined ? {} : { cursor }), timeoutMs: AGENT_CHANGES_MAX_MS },
        { timeoutMs: AGENT_CHANGES_MAX_MS + EVENT_WAIT_CLIENT_GRACE_MS, signal }
      )
    ).result
    if (!changes.changed && known) {
      return null
    }
    if (known) {
      await delayUnlessAborted(SETTLE_MS, signal)
    }
    if (signal.aborted) {
      return null
    }
    const listing = await listHostAgents(client, signal)
    // Taken before the listing, so a change during it answers the next wait at once.
    this.cursor = changes.cursor
    const next = new Map(listing.agents.map((row) => [row.paneKey, row]))
    this.known = listing.truncated ? new Map([...(known ?? []), ...next]) : next
    return known ? { changes: agentChanges(known, next, listing.truncated) } : { listing }
  }

  /** The next call compares afresh instead of waiting, so a host that is back says so at once. */
  dropped(): void {
    this.cursor = undefined
  }
}

function agentChanges(
  before: ReadonlyMap<string, AgentEventAgent>,
  after: ReadonlyMap<string, AgentEventAgent>,
  truncated: boolean
): ComparedChange[] {
  const events: ComparedChange[] = []
  for (const [paneKey, agent] of after) {
    const previous = before.get(paneKey)
    if (!previous) {
      events.push({ kind: 'opened', previousState: null, entered: true, agent })
    } else if (agentChanged(previous, agent)) {
      const entered =
        previous.state !== agent.state ||
        (agent.state !== 'working' && previous.updatedAt !== agent.updatedAt)
      events.push({ kind: 'status', previousState: previous.state, entered, agent })
    }
  }
  // A cut-off listing can't tell a closed agent from one it left out.
  if (!truncated) {
    for (const [paneKey, agent] of before) {
      if (!after.has(paneKey)) {
        events.push({ kind: 'closed', previousState: agent.state, entered: false, agent })
      }
    }
  }
  return events
}

function agentChanged(before: AgentEventAgent, after: AgentEventAgent): boolean {
  return (
    before.state !== after.state ||
    before.mainAgentState !== after.mainAgentState ||
    before.workingMode !== after.workingMode ||
    before.orcaSessionId !== after.orcaSessionId ||
    // A whole turn between two listings ends in the state it started from; only the time moved.
    (after.state !== 'working' && before.updatedAt !== after.updatedAt)
  )
}
