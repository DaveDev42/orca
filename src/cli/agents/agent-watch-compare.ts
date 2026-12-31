import { delayUnlessAborted } from '#shared/concurrency/abort-aware-delay'
import { AGENT_CHANGES_MAX_MS } from '#shared/agent-conversations/agent-conversation-contracts'
import {
  EVENT_WAIT_CLIENT_GRACE_MS,
  type AgentEvent,
  type AgentEventAgent
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  ownListedAgents,
  type AgentEventListing
} from '#shared/agent-conversations/events/agent-event-listing'
import type { RuntimeClient } from '../runtime/client'

/** Lets the rows one turn end touches settle into one listing. */
const SETTLE_MS = 300

export type ComparedChange = Pick<AgentEvent, 'kind' | 'previousState' | 'entered' | 'agent'>

export async function listHostAgents(
  client: Pick<RuntimeClient, 'call'>,
  signal?: AbortSignal
): Promise<AgentEventListing> {
  return ownListedAgents((await client.call('agent.list', {}, { signal })).result)
}

/** Follows a host that keeps no record of its events, by comparing its listings. */
export class AgentListComparison {
  private known: Map<string, AgentEventAgent> | null = null
  private cursor: string | undefined

  /** The first listing, or what changed since the last one; null when nothing did. */
  async next(
    client: Pick<RuntimeClient, 'call'>,
    signal: AbortSignal
  ): Promise<{ listing: AgentEventListing } | { changes: ComparedChange[] } | null> {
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
