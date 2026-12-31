import type { AgentEvent, AgentEventAgent, AgentEventOwnership } from './agent-event-contracts'

/** Every key given must hold; within a key any value may. Values take `*` and ignore case, except
 *  `except`, whose values are whole IDs. */
export type AgentEventFilter = {
  states?: readonly string[]
  projects?: readonly string[]
  titles?: readonly string[]
  /** A workspace folder or one above it. */
  paths?: readonly string[]
  worktreeIds?: readonly string[]
  agents?: readonly string[]
  kinds?: readonly string[]
  owners?: readonly string[]
  items?: readonly number[]
  /** Orca session IDs and pane keys to leave out. */
  except?: readonly string[]
}

export type AgentFilterSubject = AgentEventAgent & AgentEventOwnership

export function splitFilterValues(list: string): string[] {
  return list
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '')
}

/** `*` stands for any text. Walks once per part, so no value can make it slow. */
export function matchesPattern(pattern: string, value: string): boolean {
  const [first = '', ...rest] = comparable(pattern).split('*')
  const text = comparable(value)
  const last = rest.pop()
  if (last === undefined) {
    return text === first
  }
  if (!text.startsWith(first)) {
    return false
  }
  let from = first.length
  for (const part of rest) {
    const at = text.indexOf(part, from)
    if (at === -1) {
      return false
    }
    from = at + part.length
  }
  return text.length - last.length >= from && text.endsWith(last)
}

// macOS hands out decomposed Hangul and accents; the same title must match either way.
function comparable(text: string): string {
  return text.normalize('NFC').toLowerCase()
}

/** Whether a session as it is now meets the filter: what `agent list` and snapshots keep. */
export function agentMatchesFilter(filter: AgentEventFilter, agent: AgentFilterSubject): boolean {
  const { states, worktreeIds, items, except, owners } = filter
  return (
    (!states || states.includes(agent.state)) &&
    anyOf(filter.projects, agent.repo) &&
    anyOf(filter.titles, agent.title) &&
    (!filter.paths || filter.paths.some((path) => isAtOrBelow(path, agent.path))) &&
    (!worktreeIds || worktreeIds.includes(agent.worktreeId)) &&
    anyOf(filter.agents, agent.agent) &&
    anyOf(filter.kinds, agent.kind) &&
    (!owners || anyOf(owners, agent.owner?.name) || anyOf(owners, agent.owner?.id)) &&
    (!items || items.some((item) => agent.items?.includes(item) === true)) &&
    !except?.some((id) => id === agent.orcaSessionId || id === agent.paneKey)
  )
}

/** Whether an event is news to the filter's reader. A state filter hears a session enter the state,
 *  not each change inside it or its closing; a name filter also hears a session gain the name. */
export function agentEventMatchesFilter(
  filter: AgentEventFilter,
  event: Pick<AgentEvent, 'kind' | 'entered' | 'before' | 'agent'>,
  ownership: AgentEventOwnership = {}
): boolean {
  const agent = { ...event.agent, ...ownership }
  if (!agentMatchesFilter(filter, agent)) {
    return false
  }
  if (event.kind !== 'named') {
    return !filter.states || (event.kind !== 'closed' && event.entered)
  }
  const gainedTitle = filter.titles && !anyOf(filter.titles, event.before?.title)
  const gainedOwner =
    (filter.owners || filter.items) && event.before?.dispatchId !== agent.dispatchId
  if (gainedTitle || gainedOwner) {
    return true
  }
  return !filter.states && !filter.titles && !filter.owners && !filter.items
}

function anyOf(patterns: readonly string[] | undefined, value: string | null | undefined): boolean {
  return !patterns || (value != null && patterns.some((pattern) => matchesPattern(pattern, value)))
}

function isAtOrBelow(folder: string, path: string | undefined): boolean {
  if (path === undefined) {
    return false
  }
  const pattern = slashed(folder)
  return matchesPattern(pattern, slashed(path)) || matchesPattern(`${pattern}/*`, slashed(path))
}

function slashed(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/, '')
}
