import type { AgentStatusState } from '../../agent-status/contracts/agent-status-types'
import type { AgentConversationRow } from '../agent-conversation-contracts'

/** An `agent list` row without its last reply, which can be long and private, and without its host,
 *  which is always the one that reports it. */
export type AgentEventAgent = Omit<AgentConversationRow, 'lastAssistantMessage' | 'hostId'>

/** `named`: a session's title, Orca ID or Dispatch became known, or its title changed. */
export type AgentEventKind = 'opened' | 'status' | 'closed' | 'named'

/** One recorded change of a session that runs on the host that recorded it. */
export type AgentEvent = {
  /** Grows by at least one per event of a record; deleted conversations leave gaps. */
  seq: number
  at: number
  kind: AgentEventKind
  previousState: AgentStatusState | null
  /** The state began with this event, also when it repeats the one before. */
  entered: boolean
  /** Only on `named`: what the session was known by until now. */
  before?: { title: string | null; dispatchId?: string }
  agent: AgentEventAgent
  /** It happened while Orca was not running there; states in between were not seen. */
  late?: true
}

/** A place in one host's record. `record` changes when the record is made anew. */
export type AgentEventPosition = { record: string; seq: number }

export type AgentEventsResult = {
  position: AgentEventPosition
  events: AgentEvent[]
  /** More events follow `position` (or, reading backwards, precede the first one). */
  more: boolean
  /** `after` can't be continued: its events were dropped by age, or the record is another one. */
  lost?: 'expired' | 'replaced'
}

export const AGENT_EVENTS_PAGE_MAX = 500
export const AGENT_EVENTS_WAIT_MAX_MS = 60_000
/** A host answers a wait just after its deadline; a socket lost in sleep is noticed this much later. */
export const EVENT_WAIT_CLIENT_GRACE_MS = 15_000

/** What the bots' computer knows about a session: the bot it works for and that bot's items. */
export type AgentEventOwnership = { owner?: { id: string; name: string }; items?: number[] }

export type AgentOwnersResult = {
  /** One per asked session, in order. */
  sessions: AgentEventOwnership[]
  bots: { id: string; name: string }[]
}

export const AGENT_OWNERS_MAX = 2_000
