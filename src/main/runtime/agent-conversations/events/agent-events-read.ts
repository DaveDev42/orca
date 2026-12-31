import type { AgentEventsResult } from '#shared/agent-conversations/events/agent-event-contracts'
import type { AgentEventsQuery } from './agent-event-store'
import { agentEventReader } from './agent-event-recording'

const DEFAULT_LIMIT = 100

/** A page of this host's record. With `after` and `waitMs`, an empty page waits for the next event. */
export async function readAgentEvents(
  runtime: Parameters<typeof agentEventReader>[0],
  request: Omit<AgentEventsQuery, 'limit'> & { limit?: number; waitMs?: number },
  signal?: AbortSignal
): Promise<AgentEventsResult> {
  const reader = agentEventReader(runtime)
  if (!reader) {
    throw new Error('runtime_unavailable')
  }
  const { waitMs, limit = DEFAULT_LIMIT, ...query } = request
  const page = reader.read({ ...query, limit })
  if (!waitMs || !query.after || page.lost || page.events.length > 0) {
    return page
  }
  // Nothing can be recorded between the read above and this wait: both run in one turn.
  await reader.untilRecorded(waitMs, signal)
  return reader.read({ ...query, limit })
}
