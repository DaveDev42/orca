// Which enabled automations listen on which hosts now, and why a host a rule names can't be heard.
import { isAgentTrigger, type AutomationAgentTrigger } from '#shared/automation-agent-triggers'
import type { AutomationEventTrigger } from '#shared/automation-event-triggers'
import { agentEventHostKey } from '#shared/agent-conversations/events/agent-event-cursor'
import { matchesPattern } from '#shared/agent-conversations/events/agent-event-filter'
import type { AgentEventHostProblem, Automation } from '#shared/automations/automation-definition'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { isLocalEnvironmentSelector } from '#shared/cli/local-environment-selector'
import {
  readSavedEventServers,
  sessionEventHostsNamed,
  type SavedEventServers
} from '#shared/remote-runtime/host-store/session-event-host-names'
import type { AgentTriggerHostName, AgentTriggerListener } from './agent-trigger-match'

const LOCAL_ONLY = [LOCAL_EXECUTION_HOST_ID]
const NO_SERVERS: SavedEventServers = { environments: [], sends: () => false }

type RuleHolder = Pick<Automation, 'id' | 'enabled' | 'bot' | 'on' | 'createdAt'>

const hostNamesOf = (rule: AutomationAgentTrigger) => rule.hosts ?? LOCAL_ONLY

export function hasEnabledAgentRule(automations: readonly RuleHolder[]): boolean {
  return automations.some(
    ({ enabled, bot, on }) => enabled && bot !== undefined && (on ?? []).some(isAgentTrigger)
  )
}

/** The saved servers, read only when a rule names one. */
async function serversFor(
  rules: readonly AutomationAgentTrigger[],
  userDataPath: string
): Promise<SavedEventServers> {
  return rules.some((rule) => hostNamesOf(rule).some((name) => !isLocalEnvironmentSelector(name)))
    ? await readSavedEventServers(userDataPath)
    : NO_SERVERS
}

export type AgentTriggerHostListeners = {
  host: AgentTriggerHostName
  listeners: AgentTriggerListener[]
}

/** By host key. A server appears only while a person has its session events on. */
export async function agentTriggerListeners(
  automations: readonly RuleHolder[],
  userDataPath: string
): Promise<Map<string, AgentTriggerHostListeners>> {
  const rulesOf = (automation: RuleHolder) =>
    automation.enabled && automation.bot ? (automation.on ?? []).filter(isAgentTrigger) : []
  const servers = await serversFor(automations.flatMap(rulesOf), userDataPath)
  const byHost = new Map<string, AgentTriggerHostListeners>()
  for (const automation of automations) {
    for (const rule of rulesOf(automation)) {
      const hosts = new Map(
        hostNamesOf(rule)
          .flatMap((name) => {
            const named = sessionEventHostsNamed(name, servers)
            return 'hosts' in named ? named.hosts : []
          })
          .map((server) => [agentEventHostKey(server?.id ?? null), server])
      )
      for (const [key, server] of hosts) {
        const entry = byHost.get(key) ?? {
          host: { key, environmentId: server?.id ?? null, name: server?.name ?? 'this computer' },
          listeners: []
        }
        byHost.set(key, entry)
        const listener = entry.listeners.find((known) => known.automation.id === automation.id)
        if (listener) {
          listener.rules = [...listener.rules, rule]
        } else {
          const { id, createdAt, bot } = automation
          entry.listeners.push({
            automation: { id, createdAt, botId: bot?.botId ?? '' },
            rules: [rule]
          })
        }
      }
    }
  }
  return byHost
}

/** Refuses a rule on a server whose session events are off or that isn't saved here, and one for a bot
 *  this computer doesn't have: neither would ever start the automation. */
export async function assertAgentTriggersHeard(
  on: readonly AutomationEventTrigger[] | undefined,
  bots: readonly { id: string; name: string }[],
  userDataPath: string,
  saved: readonly AutomationEventTrigger[] = []
): Promise<void> {
  const kept = new Set(saved.map(({ id }) => id))
  const rules = (on ?? []).filter(isAgentTrigger).filter(({ id }) => !kept.has(id))
  const servers = await serversFor(rules, userDataPath)
  for (const rule of rules) {
    for (const name of hostNamesOf(rule)) {
      const named = sessionEventHostsNamed(name, servers)
      if ('problem' in named) {
        throw new Error(named.error)
      }
    }
    const unknown = rule.owners?.find(
      (owner) =>
        !bots.some(({ id, name }) => matchesPattern(owner, name) || matchesPattern(owner, id))
    )
    if (unknown !== undefined) {
      throw new Error(
        `No bot on this computer is named "${unknown}". \`orca bot list\` shows them.`
      )
    }
  }
}

/** Reads the servers once for a whole listing; an automation without a problem stays as it is. */
export async function withAgentEventHostProblems<A extends Pick<Automation, 'on' | 'enabled'>>(
  automations: readonly A[],
  userDataPath: string,
  tooOld: (hostKey: string) => boolean
): Promise<A[]> {
  const rulesOf = ({ on, enabled }: A) => (enabled ? (on ?? []).filter(isAgentTrigger) : [])
  const servers = await serversFor(automations.flatMap(rulesOf), userDataPath).catch(() => null)
  if (!servers) {
    return [...automations]
  }
  return automations.map((automation) => {
    const problems = new Map<string, AgentEventHostProblem>()
    for (const name of rulesOf(automation).flatMap(hostNamesOf)) {
      const named = sessionEventHostsNamed(name, servers)
      if ('problem' in named) {
        problems.set(name, { host: name, why: named.problem === 'off' ? 'off' : 'missing' })
        continue
      }
      for (const server of named.hosts) {
        if (server && tooOld(agentEventHostKey(server.id))) {
          problems.set(server.name, { host: server.name, why: 'too-old' })
        }
      }
    }
    return problems.size > 0
      ? { ...automation, agentEventHostProblems: [...problems.values()] }
      : automation
  })
}
