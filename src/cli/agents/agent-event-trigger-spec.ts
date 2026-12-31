// `--on "agent.status state=waiting,blocked host=* except=me"`: rules on what agent sessions do, with
// the filters `agent watch` takes.
import { createHash } from 'node:crypto'
import {
  AGENT_TRIGGER_RUNS_PER_HOUR,
  AGENT_TRIGGER_SELF,
  AGENT_TRIGGER_SETTLE_MS,
  type AutomationAgentTrigger
} from '#shared/automation-agent-triggers'
import { AUTOMATION_EVENT_KINDS } from '#shared/automation-event-triggers'
import { isLocalEnvironmentSelector } from '#shared/cli/local-environment-selector'
import { EVENT_WORDS } from '../automations/automation-event-words'
import { RuntimeClientError } from '../runtime/connection/types'
import { exceptedSessionId, filterList, sharedAgentFilters } from './agent-event-filter-flags'

type Entry = readonly [key: string, value: string, ...written: string[]]

const KEYS = [
  'host',
  'project',
  'in',
  'title',
  'state',
  'agent',
  'kind',
  'owner',
  'item',
  'except'
] as const
type Key = (typeof KEYS)[number]

function invalid(message: string): RuntimeClientError {
  return new RuntimeClientError('invalid_argument', message)
}

/** The rule's event when the head names one of these, else null. */
export function agentTriggerEvent(head: string): AutomationAgentTrigger['event'] | null {
  return AUTOMATION_EVENT_KINDS.agent.find((event) => `agent.${event}` === head) ?? null
}

export function parseAgentTrigger(
  spec: string,
  event: AutomationAgentTrigger['event'],
  entries: readonly Entry[]
): AutomationAgentTrigger {
  // A closed or just opened session enters no state to match.
  const keys = KEYS.filter((key) => key !== 'state' || event === 'status')
  const values = new Map<Key, string>()
  for (const [key, value] of entries) {
    const known = keys.find((entry) => entry === key)
    if (!known) {
      throw invalid(
        `Unknown filter "${key}=" in --on "${spec}". agent.${event} takes ${keys.map((entry) => `${entry}=`).join(', ')}.`
      )
    }
    if (values.has(known) || !value.trim()) {
      throw invalid(`--on "${spec}" needs one value for ${known}=.`)
    }
    values.set(known, value)
  }
  const spelled = (name: string) => `--on "${spec}": ${name}=`
  const read = (name: string) => values.get(KEYS.find((key) => key === name) ?? 'in')
  const lists = {
    hosts: filterList(values.get('host'), spelled('host'))?.map((host) =>
      isLocalEnvironmentSelector(host) ? 'local' : host
    ),
    ...sharedAgentFilters(read, spelled),
    paths: filterList(values.get('in'), spelled('in')),
    except: filterList(values.get('except'), spelled('except'))?.map((value) =>
      value.toLowerCase() === AGENT_TRIGGER_SELF ? AGENT_TRIGGER_SELF : exceptedSessionId(value)
    )
  }
  const rule = {
    source: 'agent' as const,
    event,
    ...listed('hosts', lists.hosts),
    ...listed('states', lists.states),
    ...listed('projects', lists.projects),
    ...listed('paths', lists.paths),
    ...listed('titles', lists.titles),
    ...listed('agents', lists.agents),
    ...listed('kinds', lists.kinds),
    ...listed('owners', lists.owners),
    ...listed('items', lists.items),
    ...listed('except', lists.except)
  }
  // An unchanged rule keeps its id, so run history and its place in each host's record hold.
  const digest = createHash('sha256').update(JSON.stringify(rule)).digest('hex')
  return { id: `on-${digest.slice(0, 16)}`, ...rule }
}

function listed<Name extends string, Value extends string | number>(
  name: Name,
  list: readonly Value[] | undefined
): Partial<Record<Name, Value[]>> {
  const field: Partial<Record<Name, Value[]>> = {}
  if (list) {
    field[name] = [...new Set(list)].sort((a, b) => (a < b ? -1 : 1))
  }
  return field
}

function valuesByKey(rule: AutomationAgentTrigger): [Key, readonly (string | number)[]][] {
  const { hosts, states, projects, paths, titles, agents, kinds, owners, items, except } = rule
  const all: [Key, readonly (string | number)[] | undefined][] = [
    ['host', hosts],
    ['state', states],
    ['project', projects],
    ['in', paths],
    ['title', titles],
    ['agent', agents],
    ['kind', kinds],
    ['owner', owners],
    ['item', items],
    ['except', except]
  ]
  return all.flatMap(([key, list]) => {
    const given: [Key, readonly (string | number)[]][] = list ? [[key, list]] : []
    return given
  })
}

/** The rule as an --on value; parsing it gives the same rule back. */
export function formatAgentTrigger(rule: AutomationAgentTrigger): string {
  return [
    `agent.${rule.event}`,
    ...valuesByKey(rule).map(([key, list]) => {
      const value = list.join(',')
      return `${key}=${/[\s"\\]/.test(value) ? `"${value.replace(/["\\]/g, '\\$&')}"` : value}`
    })
  ].join(' ')
}

const NARROWED: Record<Exclude<Key, 'state'>, string> = {
  host: 'on host',
  project: 'in project',
  in: 'under',
  title: 'titled',
  agent: 'running',
  kind: 'of kind',
  owner: 'working for',
  item: 'on item',
  except: 'except'
}

/** What starts it, in words: "an agent session is waiting or blocked, on host *, except me". */
export function describeAgentTrigger(rule: AutomationAgentTrigger): string {
  return [
    rule.states ? `an agent session is ${rule.states.join(' or ')}` : EVENT_WORDS.agent[rule.event],
    ...valuesByKey(rule).flatMap(([key, list]) =>
      key === 'state' ? [] : [`${NARROWED[key]} ${list.join(' or ')}`]
    )
  ].join(', ')
}

export const AGENT_TRIGGER_OPTIONS = [
  'agent (sessions of coding agents in Orca):',
  `  agent.status  when ${EVENT_WORDS.agent.status}; with state= only when it enters one of those states and is still in one ${AGENT_TRIGGER_SETTLE_MS / 1000} seconds later`,
  `  agent.opened  when ${EVENT_WORDS.agent.opened}`,
  `  agent.closed  when ${EVENT_WORDS.agent.closed}`,
  '  state=<states>  agent.status only: working, blocked, waiting, done',
  '  host=<hosts>  local, or saved servers by name or ID, `*` for any text; this computer by default. A server counts only while a person has its session events on in Settings → Remote Orca Servers; host=* leaves the others out',
  '  project=, title=, agent=  the project, title or agent, `*` for any text (title="*deploy*")',
  '  in=<folders>  a workspace folder or one above it',
  '  kind=<kinds>  chat or terminal',
  '  owner=<bots>  only sessions working for these bots of this computer, by name or ID',
  '  item=<numbers>  only sessions working on these bot items',
  '  except=<sessions>  never these Orca session IDs or pane keys; me is this bot',
  `  Filters are the ones \`orca agent watch\` takes, values comma-separated. This bot's own chats and the sessions this automation's runs start never start it. At most ${AGENT_TRIGGER_RUNS_PER_HOUR} runs an hour; what is skipped shows in its runs. Events that came while Orca was off start it when Orca is back, the latest of each session.`
].join('\n')
