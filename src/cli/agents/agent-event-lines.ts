import type {
  AgentEvent,
  AgentEventAgent
} from '#shared/agent-conversations/events/agent-event-contracts'
import {
  encodeAgentEventCursor,
  type AgentEventPositions
} from '#shared/agent-conversations/events/agent-event-cursor'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import { terminalSafeLine } from '#shared/terminal/output/terminal-safe-text'
import type { AgentEventHost } from './agent-event-hosts'

type HostRef = Pick<AgentEventHost, 'id' | 'name'>

export type AgentEventHostLine =
  /** `resumable: false`: an old host, compared with its last listing; a cursor can't continue it.
   *  `ownersKnown: false`: it can't say whose workers it runs, so --owner and --item miss them. */
  | { type: 'host'; status: 'connected'; resumable?: false; ownersKnown?: false }
  | { type: 'host'; status: 'disconnected' | 'unsupported'; reason: string }
  | { type: 'events_lost'; reason: 'expired' | 'replaced' | 'unsupported' }
  | { type: 'snapshot'; agents: AgentEventAgent[]; truncated: boolean }
  | {
      type: 'change'
      change: AgentEvent['kind']
      agent: AgentEventAgent
      previousState: AgentEvent['previousState']
      previousTitle?: string | null
      seq?: number
      late?: true
    }

type AgentEventEndLine = {
  type: 'end'
  reason: 'timeout' | 'stopped' | 'complete' | 'limit' | 'error'
  error?: { code: string; message: string }
}

export type AgentEventLine = { at: number; cursor: string } & (
  | ({ host: HostRef } & AgentEventHostLine)
  | AgentEventEndLine
)

export function hostLine(
  host: HostRef,
  body: AgentEventHostLine,
  positions: AgentEventPositions,
  at = Date.now()
): AgentEventLine {
  const { id, name } = host
  return { at, host: { id, name }, ...body, cursor: encodeAgentEventCursor(positions) }
}

export function endLine(
  body: Omit<AgentEventEndLine, 'type'>,
  positions: AgentEventPositions
): AgentEventLine {
  return { at: Date.now(), type: 'end', ...body, cursor: encodeAgentEventCursor(positions) }
}

export function changeOf(event: AgentEvent): Extract<AgentEventHostLine, { type: 'change' }> {
  return {
    type: 'change',
    change: event.kind,
    agent: event.agent,
    previousState: event.previousState,
    ...(event.before ? { previousTitle: event.before.title } : {}),
    seq: event.seq,
    ...(event.late ? { late: true } : {})
  }
}

/** One line for a person; a title is whatever a program set, so nothing in it reaches the terminal
 *  as a command. */
export function formatAgentEventLine(line: AgentEventLine): string {
  const time = new Date(line.at).toLocaleTimeString([], { hour12: false })
  if (line.type === 'end') {
    const why = {
      timeout: 'Time is up.',
      stopped: 'Stopped.',
      complete: 'No more events.',
      limit: 'More events follow.',
      error: `Failed: ${line.error?.message ?? 'unknown error'}`
    }[line.reason]
    return `${time} ${terminalSafeLine(why)} Continue with --cursor ${line.cursor}`
  }
  return `${time} ${terminalSafeLine(`${line.host.name}: ${bodyText(line)}`)}`
}

function bodyText(line: AgentEventHostLine): string {
  switch (line.type) {
    case 'host':
      return [
        line.status,
        ...('reason' in line ? [`(${line.reason})`] : []),
        ...('resumable' in line ? ['(older Orca: a cursor cannot continue it)'] : []),
        ...('ownersKnown' in line ? ['(older Orca: cannot say whose workers it runs)'] : [])
      ].join(' ')
    case 'events_lost':
      return `some events are gone (${line.reason}); this is what is open now`
    case 'snapshot':
      return line.agents.length === 0
        ? 'no matching agents are open'
        : `${line.agents.length} open${line.truncated ? ' (incomplete)' : ''}: ${line.agents.map((agent) => `${agentText(agent)}, ${agent.state}`).join('; ')}`
    case 'change':
      return `${agentText(line.agent)}: ${changeText(line)}${line.late ? ' (while Orca was not running)' : ''}`
  }
}

function changeText(line: Extract<AgentEventHostLine, { type: 'change' }>): string {
  const { state } = line.agent
  switch (line.change) {
    case 'opened':
      return `opened, ${state}`
    case 'closed':
      return `closed, was ${state}`
    case 'named':
      return `now named, ${state}`
    case 'status':
      return line.previousState === state ? `${state} again` : `${line.previousState} → ${state}`
  }
}

function agentText(agent: AgentEventAgent): string {
  const id = agent.orcaSessionId ? ` ${ORCA_SESSION_ADDRESS_PREFIX}${agent.orcaSessionId}` : ''
  return `${agent.repo ? `${agent.repo} › ` : ''}${agent.workspace} · ${agent.agent ?? 'agent'} ${agent.kind}${agent.title ? ` "${agent.title}"` : ''}${id}`
}
