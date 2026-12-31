// Automation rules on what agent sessions do: matched on the bot's host, from its own record of
// session events and those of the paired servers a person switched on. Never sent to Orca Cloud.
import type { AgentEventFilter } from './agent-conversations/events/agent-event-filter'
import type { AgentConversationKind } from './agent-conversations/agent-conversation-contracts'
import {
  AGENT_STATUS_STATES,
  type AgentStatusState
} from './agent-status/contracts/agent-status-types'

export type AgentEventSource = 'agent'

/** A `state=` rule starts a run only for a session still in the state after this long, so a prompt
 *  the person answers at once costs none. */
export const AGENT_TRIGGER_SETTLE_MS = 30_000
/** Two automations can wake each other, so each starts at most this many runs an hour on session events. */
export const AGENT_TRIGGER_RUNS_PER_HOUR = 20

/** `except=me`: the bot itself, whose own chats and runs never start it anyway. */
export const AGENT_TRIGGER_SELF = 'me'

/** Within a filter any value may match, and every filter given must; text takes `*` and ignores case. */
export type AutomationAgentTrigger = {
  id: string
  source: AgentEventSource
  event: 'status' | 'opened' | 'closed'
  /** Hosts as written: `local`, a saved server's name or ID, or a pattern; absent is this computer.
   *  A pattern reaches only the servers whose session events are on when it is read. */
  hosts?: string[]
  /** agent.status only; absent takes every change. */
  states?: AgentStatusState[]
  projects?: string[]
  /** A workspace folder or one above it. */
  paths?: string[]
  titles?: string[]
  agents?: string[]
  kinds?: AgentConversationKind[]
  /** Bots of this computer, by name or ID. */
  owners?: string[]
  /** Those bots' item numbers. */
  items?: number[]
  /** Orca session IDs or pane keys; `me` is the bot itself. */
  except?: string[]
}

/** What Orca itself knows of the session a run started on. */
export type AutomationRunAgent = {
  /** The saved server it runs on; absent is this computer. */
  environmentId?: string
  host: string
  /** Its Orca session ID; null for a terminal without one. */
  sessionId: string | null
  paneKey: string
  state: AgentStatusState
}

export function isAgentTrigger<Rule extends { source: string }>(
  trigger: Rule
): trigger is Extract<Rule, { source: AgentEventSource }> {
  return trigger.source === 'agent'
}

/** The rule's filter for the one predicate `agent watch` and `agent events` use. */
export function agentTriggerFilter(rule: AutomationAgentTrigger): AgentEventFilter {
  const { states, projects, paths, titles, agents, kinds, owners, items } = rule
  const except = rule.except?.filter((id) => id !== AGENT_TRIGGER_SELF)
  return { states, projects, paths, titles, agents, kinds, owners, items, except }
}

export const AGENT_TRIGGER_KINDS: readonly AgentConversationKind[] = ['chat', 'terminal']
const MAX_VALUES = 20
const MAX_VALUE_LENGTH = 400

export function assertAgentTrigger(trigger: AutomationAgentTrigger): void {
  const texts = [
    trigger.hosts,
    trigger.states,
    trigger.projects,
    trigger.paths,
    trigger.titles,
    trigger.agents,
    trigger.kinds,
    trigger.owners,
    trigger.except
  ]
  const lists = [...texts, trigger.items].filter((list) => list !== undefined)
  // An empty list matches nothing, so the rule would never start the automation.
  if (lists.some((list) => list.length === 0)) {
    throw new Error(`The agent.${trigger.event} trigger has an empty filter.`)
  }
  if (
    lists.some((list) => list.length > MAX_VALUES) ||
    texts.some((list) => list?.some((value) => !value || value.length > MAX_VALUE_LENGTH))
  ) {
    throw new Error(`The agent.${trigger.event} trigger's filters are too long.`)
  }
  if (
    trigger.states?.some((state) => !AGENT_STATUS_STATES.includes(state)) ||
    trigger.kinds?.some((kind) => !AGENT_TRIGGER_KINDS.includes(kind)) ||
    trigger.items?.some((item) => !Number.isSafeInteger(item) || item < 1)
  ) {
    throw new Error(`The agent.${trigger.event} trigger has a filter value Orca doesn't know.`)
  }
  if (trigger.states && trigger.event !== 'status') {
    throw new Error(`state= is for agent.status only, not agent.${trigger.event}.`)
  }
}
