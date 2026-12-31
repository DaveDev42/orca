// Which session events start which rule, and which runs they leave owed.
import {
  agentTriggerFilter,
  AGENT_TRIGGER_SETTLE_MS,
  type AutomationAgentTrigger
} from '#shared/automation-agent-triggers'
import type { AutomationRunEvent } from '#shared/automation-event-triggers'
import type {
  AgentEvent,
  AgentEventAgent,
  AgentEventOwnership,
  AgentEventPosition
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  agentEventMatchesFilter,
  agentMatchesFilter
} from '#shared/agent-conversations/events/agent-event-filter'
import type { PendingAgentRun } from './agent-trigger-state'

/** An opened session learns its Dispatch, and so whose it is, a moment later. */
const NAMING_SETTLE_MS = 5_000

export type AgentTriggerHostName = { key: string; environmentId: string | null; name: string }

/** An automation's rules that listen on one host. */
export type AgentTriggerListener = {
  automation: { id: string; botId: string; createdAt: number }
  rules: readonly AutomationAgentTrigger[]
}

export type HeardAgentEvent = {
  event: AgentEvent
  ownership: AgentEventOwnership
  /** The bot's own chat, or work this automation's runs started. */
  own: boolean
}

function starts(rule: AutomationAgentTrigger, { event, ownership }: HeardAgentEvent): boolean {
  const filter = agentTriggerFilter(rule)
  switch (rule.event) {
    case 'status':
      return rule.states
        ? agentEventMatchesFilter(filter, event, ownership)
        : event.kind === 'status' &&
            event.entered &&
            agentMatchesFilter(filter, { ...event.agent, ...ownership })
    case 'opened':
      return (
        (event.kind === 'opened' && agentMatchesFilter(filter, { ...event.agent, ...ownership })) ||
        (firstNamed(rule, event) && agentEventMatchesFilter(filter, event, ownership))
      )
    case 'closed':
      return event.kind === 'closed' && agentMatchesFilter(filter, { ...event.agent, ...ownership })
  }
}

/** A session opens before its title and Dispatch are known, so a filter on those waits for them. */
function firstNamed({ titles, owners, items }: AutomationAgentTrigger, event: AgentEvent): boolean {
  return (
    event.kind === 'named' && Boolean((titles && event.before?.title === null) || owners || items)
  )
}

/** The runs a listener owes after these events: a session's newer event replaces its older one, and
 *  leaving the rule's states ends what entering them began. */
export function pendingAfterEvents(
  pending: readonly PendingAgentRun[],
  { automation, rules }: AgentTriggerListener,
  host: AgentTriggerHostName,
  record: string,
  events: readonly HeardAgentEvent[],
  now: number
): PendingAgentRun[] {
  let owed = [...pending]
  for (const heard of events) {
    const { kind, agent, seq, at } = heard.event
    for (const rule of rules) {
      const isThis = (run: PendingAgentRun) =>
        run.event.triggerId === rule.id && run.paneKey === agent.paneKey
      const left = rule.states && (kind === 'closed' || !rule.states.includes(agent.state))
      const starting = !heard.own && starts(rule, heard)
      if (left || heard.own || starting) {
        owed = owed.filter((run) => !isThis(run))
      }
      if (starting) {
        owed.push({
          paneKey: agent.paneKey,
          dueAt: now + (rule.states ? AGENT_TRIGGER_SETTLE_MS : NAMING_SETTLE_MS),
          // The other host's clock can be behind, and an event from before the automation starts nothing.
          event: runEvent(rule, host, { record, seq }, agent, Math.max(at, automation.createdAt))
        })
      }
    }
  }
  return owed
}

/** What a listener is owed when its events are gone: each session in a matching state now, once, and
 *  a line in the history for the rules that can't tell what they missed. */
export function pendingAfterLoss(
  { rules }: AgentTriggerListener,
  host: AgentTriggerHostName,
  position: AgentEventPosition,
  agents: readonly { agent: AgentEventAgent; ownership: AgentEventOwnership; own: boolean }[],
  now: number
): PendingAgentRun[] {
  return rules.flatMap((rule): PendingAgentRun[] => {
    if (!rule.states) {
      const {
        agent: _none,
        text: _text,
        subject: _subject,
        ...event
      } = runEvent(rule, host, position, null, now)
      return [{ paneKey: '', dueAt: now, event, lost: true }]
    }
    const filter = agentTriggerFilter(rule)
    return agents
      .filter(
        ({ agent, ownership, own }) =>
          !own && agentMatchesFilter(filter, { ...agent, ...ownership })
      )
      .map(({ agent }) => ({
        paneKey: agent.paneKey,
        dueAt: now + AGENT_TRIGGER_SETTLE_MS,
        event: runEvent(rule, host, position, agent, now)
      }))
  })
}

function runEvent(
  rule: AutomationAgentTrigger,
  { key, environmentId, name }: AgentTriggerHostName,
  { record, seq }: AgentEventPosition,
  agent: AgentEventAgent | null,
  occurredAt: number
): AutomationRunEvent {
  const event = {
    triggerId: rule.id,
    source: 'agent' as const,
    event: rule.event,
    key: `agent:${key}:${record}:${seq}${agent ? `:${agent.paneKey}` : ''}`,
    occurredAt,
    place: name
  }
  if (!agent) {
    return event
  }
  return {
    ...event,
    subject: `agent:${key}:${agent.orcaSessionId ?? agent.paneKey}`,
    text: [
      `Title: ${agent.title ?? '(none)'}`,
      ...(agent.repo ? [`Project: ${agent.repo}`] : []),
      `Workspace: ${agent.workspace}`
    ].join('\n'),
    agent: {
      ...(environmentId ? { environmentId } : {}),
      host: name,
      sessionId: agent.orcaSessionId,
      paneKey: agent.paneKey,
      state: agent.state
    }
  }
}
