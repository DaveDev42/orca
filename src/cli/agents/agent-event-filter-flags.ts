import { AGENT_TRIGGER_KINDS } from '#shared/automation-agent-triggers'
import {
  splitFilterValues,
  type AgentEventFilter
} from '#shared/agent-conversations/events/agent-event-filter'
import { readCallerPaneKey } from '#shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import { readInjectedAgentSessionId } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { chatPaneKey } from '#shared/agent-session/view/chat-pane-address'
import { AGENT_STATUS_STATES } from '#shared/agent-status/contracts/agent-status-types'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

/** Every filter flag but `--worktree`, which only a host can resolve. */
export function agentEventFilter(flags: Map<string, string | boolean>): AgentEventFilter {
  const read = (name: string) => getOptionalStringFlag(flags, name)
  const spelled = (name: string) => `--${name}`
  return {
    ...sharedAgentFilters(read, spelled),
    paths: filterList(read('path'), spelled('path')),
    except: filterList(read('except'), spelled('except'))?.flatMap(exceptedIds)
  }
}

/** The filters whose flag and `--on` key share a name. `spelled` is how the caller writes one. */
export function sharedAgentFilters(
  read: (name: string) => string | undefined,
  spelled: (name: string) => string
) {
  const values = (name: string) => filterList(read(name), spelled(name))
  const oneOf = <Value extends string>(
    name: string,
    known: readonly Value[]
  ): Value[] | undefined =>
    values(name)?.map((value) => {
      const chosen = known.find((entry) => entry === value.toLowerCase())
      if (!chosen) {
        throw new RuntimeClientError(
          'invalid_argument',
          `${spelled(name)} takes ${known.join(', ')}, separated by commas.`
        )
      }
      return chosen
    })
  return {
    states: oneOf('state', AGENT_STATUS_STATES),
    kinds: oneOf('kind', AGENT_TRIGGER_KINDS),
    projects: values('project'),
    titles: values('title'),
    agents: values('agent'),
    owners: values('owner'),
    items: values('item')?.map((value) => itemNumber(value, spelled('item')))
  }
}

export function filterList(list: string | undefined, spelled: string): string[] | undefined {
  if (list === undefined) {
    return undefined
  }
  const parts = splitFilterValues(list)
  if (parts.length === 0) {
    throw new RuntimeClientError('invalid_argument', `${spelled} needs at least one value.`)
  }
  return parts
}

function itemNumber(value: string, spelled: string): number {
  const text = value.replace(/^#/, '')
  if (!/^[1-9]\d{0,14}$/.test(text)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${spelled} takes item numbers, not "${value}".`
    )
  }
  return Number(text)
}

export function exceptedSessionId(value: string): string {
  return value.startsWith(ORCA_SESSION_ADDRESS_PREFIX)
    ? value.slice(ORCA_SESSION_ADDRESS_PREFIX.length)
    : value
}

function exceptedIds(value: string): string[] {
  if (value.toLowerCase() !== 'me') {
    return [exceptedSessionId(value)]
  }
  const ids = callerSessionIds()
  if (ids.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--except me works only inside an Orca agent. Name a session by its ID instead.'
    )
  }
  return ids
}

/** What the agent that runs this command is known by; empty for a person's own shell. */
export function callerSessionIds(): string[] {
  const paneKey = readCallerPaneKey(process.env)
  const sessionId = readInjectedAgentSessionId()
  return [
    ...(paneKey ? [paneKey] : []),
    // After a chat's /clear its session is no longer the ID the chat goes by; its pane still is.
    ...(sessionId ? [sessionId, chatPaneKey(sessionId)] : [])
  ]
}
