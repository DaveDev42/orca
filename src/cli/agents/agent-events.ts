import {
  AGENT_EVENTS_PAGE_MAX,
  type AgentEvent,
  type AgentEventPosition,
  type AgentEventsResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import { agentEventHostKey } from '#shared/agent-conversations/events/agent-event-cursor'
import { agentMatchesFilter } from '#shared/agent-conversations/events/agent-event-filter'
import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalPositiveIntegerValueFlag } from '../orchestration/numeric-flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { readSince } from '../session-search/search-command-arguments'
import type { AgentEventHost } from './agent-event-hosts'
import {
  changeOf,
  endLine,
  formatAgentEventLine,
  hostLine,
  type AgentEventHostLine,
  type AgentEventLine
} from './agent-event-lines'
import { writeEventLine } from './agent-event-output'
import { agentEventRequest, type AgentEventRequest } from './agent-event-request'
import { listHostAgents } from './agent-watch-compare'
import { matchingAgentEvents } from './agent-watch-host'

export const AGENT_EVENTS_DEFAULT_LIMIT = 100
export const AGENT_EVENTS_MAX_LIMIT = 1_000

export const AGENT_EVENTS_HANDLERS: Record<string, CommandHandler> = {
  'agent events': async (context) => {
    const { flags, json } = context
    const limit = getOptionalPositiveIntegerValueFlag(flags, 'limit') ?? AGENT_EVENTS_DEFAULT_LIMIT
    if (limit > AGENT_EVENTS_MAX_LIMIT) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--limit can be at most ${AGENT_EVENTS_MAX_LIMIT}.`
      )
    }
    const since = readSince(flags)
    const { lines, failed } = await readPastAgentEvents(await agentEventRequest(context), {
      limit,
      ...(since === undefined ? {} : { since: Date.parse(since) })
    })
    for (const line of lines) {
      if (!(await writeEventLine(json ? JSON.stringify(line) : formatAgentEventLine(line)))) {
        break
      }
    }
    process.exitCode = failed ? 1 : 0
  }
}

type PastQuery = { limit: number; since?: number }

/** One host's part of the answer. `start` is its place before `events`, `end` after all it has. */
type HostPast = {
  host: AgentEventHost
  notes: AgentEventHostLine[]
  events: AgentEvent[]
  start: AgentEventPosition | null
  end: AgentEventPosition | null
  more: boolean
  failure?: { code: string; message: string }
}

/** From a cursor or a time, the oldest matching events first; with neither, the newest ones. */
export async function readPastAgentEvents(
  request: AgentEventRequest,
  query: PastQuery
): Promise<{ lines: AgentEventLine[]; failed: boolean }> {
  const pasts = await Promise.all(request.hosts.map((host) => readHost(host, request, query)))
  const reached: Record<string, AgentEventPosition> = { ...request.positions }
  const reach = ({ host }: HostPast, position: AgentEventPosition | null): void => {
    if (position) {
      reached[agentEventHostKey(host.environmentId)] = position
    }
  }
  // Each host's own order holds; between hosts, whose clocks differ, the time only interleaves.
  const merged = pasts
    .flatMap((past) => {
      let at = 0
      return past.events.map((event) => ({ past, event, at: (at = Math.max(at, event.at)) }))
    })
    .sort((a, b) => a.at - b.at)
  const forward = (past: HostPast): boolean =>
    query.since !== undefined ||
    request.positions[agentEventHostKey(past.host.environmentId)] !== undefined
  const newest = !pasts.some(forward)
  const shown = newest ? merged.slice(-query.limit) : merged.slice(0, query.limit)
  const cut = newest ? merged.slice(0, -query.limit) : []
  pasts.forEach((past) => reach(past, past.start))
  // Newest first means the ones left out are older, so the cursor is past them.
  cut.forEach(({ past, event }) => reach(past, positionOf(past, event)))
  const lines: AgentEventLine[] = pasts.flatMap((past) =>
    past.notes.map((note) => hostLine(past.host, note, reached))
  )
  for (const { past, event } of shown) {
    reach(past, positionOf(past, event))
    lines.push(hostLine(past.host, changeOf(event), reached, event.at))
  }
  const shownEvents = new Set(shown.map(({ event }) => event))
  const more = !newest && (merged.length > shown.length || pasts.some((past) => past.more))
  for (const past of pasts) {
    const all = !past.more && past.events.every((event) => shownEvents.has(event))
    if (newest || all) {
      reach(past, past.end)
    }
  }
  const failure = pasts.find((past) => past.failure)?.failure
  lines.push(
    endLine(
      failure ? { reason: 'error', error: failure } : { reason: more ? 'limit' : 'complete' },
      reached
    )
  )
  return { lines, failed: failure !== undefined }
}

function positionOf(past: HostPast, event: AgentEvent): AgentEventPosition | null {
  return past.end && { record: past.end.record, seq: event.seq }
}

async function readHost(
  host: AgentEventHost,
  request: AgentEventRequest,
  { limit, since }: PastQuery
): Promise<HostPast> {
  const after = request.positions[agentEventHostKey(host.environmentId)]
  const past: HostPast = {
    host,
    notes: [],
    events: [],
    start: after ?? null,
    end: null,
    more: false
  }
  try {
    const client = host.connect()
    const read = async (place: {
      after?: AgentEventPosition
      since?: number
      before?: number
    }): Promise<AgentEventsResult> =>
      (await client.call('agent.events', { ...place, limit: AGENT_EVENTS_PAGE_MAX })).result
    const matching = (events: readonly AgentEvent[]): Promise<AgentEvent[]> =>
      matchingAgentEvents({ ...request, host }, events)
    if (!after && since === undefined) {
      return await readNewest(past, read, matching, limit)
    }
    let page = await read({
      ...(after ? { after } : {}),
      ...(since === undefined ? {} : { since })
    })
    if (page.lost) {
      const { agents, truncated } = await listHostAgents(client)
      const owned = await request.owners(agents, host.environmentId === null)
      past.notes.push(
        { type: 'events_lost', reason: page.lost },
        {
          type: 'snapshot',
          agents: agents.filter((_, index) => agentMatchesFilter(request.filter, owned[index]!)),
          truncated
        }
      )
      return { ...past, start: page.position, end: page.position }
    }
    const { record } = page.position
    past.start ??= { record, seq: (page.events[0]?.seq ?? page.position.seq + 1) - 1 }
    past.events = await matching(page.events)
    while (page.more && past.events.length <= limit) {
      page = await read({ after: page.position, ...(since === undefined ? {} : { since }) })
      past.events.push(...(await matching(page.events)))
    }
    return { ...past, end: page.position, more: page.more }
  } catch (error) {
    return failedHost(past, error)
  }
}

async function readNewest(
  past: HostPast,
  read: (place: { before?: number }) => Promise<AgentEventsResult>,
  matching: (events: readonly AgentEvent[]) => Promise<AgentEvent[]>,
  limit: number
): Promise<HostPast> {
  let page = await read({})
  const end = page.position
  let events = await matching(page.events)
  let oldest = page.events[0]?.seq
  while (page.more && events.length < limit && oldest !== undefined) {
    page = await read({ before: oldest })
    oldest = page.events[0]?.seq
    events = [...(await matching(page.events)), ...events]
  }
  return {
    ...past,
    start: { record: end.record, seq: (events[0]?.seq ?? end.seq + 1) - 1 },
    events,
    end
  }
}

function failedHost(past: HostPast, error: unknown): HostPast {
  if (!(error instanceof RuntimeClientError)) {
    throw error
  }
  const old = isMethodMissing(error, HOSTS_BEFORE.v1_4_330)
  const reason = old
    ? 'This Orca host keeps no record of session events yet. Update Orca on that host.'
    : error.code
  return {
    ...past,
    notes: [{ type: 'host', status: old ? 'unsupported' : 'disconnected', reason }],
    events: [],
    failure: {
      code: old ? 'incompatible_runtime' : error.code,
      message: `${past.host.name}: ${old ? reason : error.message}`
    }
  }
}
