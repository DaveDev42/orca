import {
  splitFilterValues,
  type AgentEventFilter
} from '#shared/agent-conversations/events/agent-event-filter'
import type { AgentEventAgent } from '#shared/agent-conversations/events/agent-event-contracts'
import type { AgentConversationKind } from '#shared/agent-conversations/agent-conversation-contracts'
import { readCallerPaneKey } from '#shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import { readInjectedAgentSessionId } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { chatPaneKey } from '#shared/agent-session/view/chat-pane-address'
import { AGENT_STATUS_STATES } from '#shared/agent-status/contracts/agent-status-types'
import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

const KINDS: readonly AgentConversationKind[] = ['chat', 'terminal']

/** Every filter flag but `--worktree`, which only a host can resolve. */
export function agentEventFilter(flags: Map<string, string | boolean>): AgentEventFilter {
  const values = (name: string): string[] | undefined => {
    const list = getOptionalStringFlag(flags, name)
    if (list === undefined) {
      return undefined
    }
    const parts = splitFilterValues(list)
    if (parts.length === 0) {
      throw new RuntimeClientError('invalid_argument', `--${name} needs at least one value.`)
    }
    return parts
  }
  const oneOf = (name: string, known: readonly string[]): string[] | undefined => {
    const chosen = values(name)?.map((value) => value.toLowerCase())
    if (chosen?.some((value) => !known.includes(value))) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--${name} takes ${known.join(', ')}, separated by commas.`
      )
    }
    return chosen
  }
  const filter: AgentEventFilter = {
    states: oneOf('state', AGENT_STATUS_STATES),
    kinds: oneOf('kind', KINDS),
    projects: values('project'),
    titles: values('title'),
    paths: values('path'),
    agents: values('agent'),
    owners: values('owner'),
    items: values('item')?.map(itemNumber),
    except: values('except')?.flatMap(exceptedIds)
  }
  return filter
}

function itemNumber(value: string): number {
  const text = value.replace(/^#/, '')
  if (!/^[1-9]\d{0,14}$/.test(text)) {
    throw new RuntimeClientError('invalid_argument', `--item takes item numbers, not "${value}".`)
  }
  return Number(text)
}

function exceptedIds(value: string): string[] {
  if (value.toLowerCase() !== 'me') {
    return [
      value.startsWith(ORCA_SESSION_ADDRESS_PREFIX)
        ? value.slice(ORCA_SESSION_ADDRESS_PREFIX.length)
        : value
    ]
  }
  const paneKey = readCallerPaneKey(process.env)
  const sessionId = readInjectedAgentSessionId()
  const ids = [
    ...(paneKey ? [paneKey] : []),
    // After a chat's /clear its session is no longer the ID the chat goes by; its pane still is.
    ...(sessionId ? [sessionId, chatPaneKey(sessionId)] : [])
  ]
  if (ids.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--except me works only inside an Orca agent. Name a session by its ID instead.'
    )
  }
  return ids
}

/** Old hosts leave out the folder, which a worktree's ID also holds. */
export function withWorkspacePath<Row extends AgentEventAgent>(row: Row): Row {
  const path = row.path ?? splitWorktreeIdForFilesystem(row.worktreeId)?.worktreePath
  return path === undefined || row.path !== undefined ? row : { ...row, path }
}
