import { getIntlLocale, translate } from '@/i18n/i18n'
import { agentStateLabel } from '@/lib/agent-status/presentation/agent-state-label'
import { AGENT_TRIGGER_SELF, type AutomationAgentTrigger } from '#shared/automation-agent-triggers'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'

/** A session event rule's filters: "still Waiting or Blocked after 30 seconds", "on Build server". */
export function agentTriggerPhrases(rule: AutomationAgentTrigger): string[] {
  const either = new Intl.ListFormat(getIntlLocale(), { type: 'disjunction' })
  const phrase = (
    values: readonly (string | number)[] | undefined,
    say: (joined: string) => string
  ): string[] => (values?.length ? [say(either.format(values.map(String)))] : [])
  const hosts = (rule.hosts ?? [LOCAL_EXECUTION_HOST_ID]).map((host) =>
    host === LOCAL_EXECUTION_HOST_ID
      ? translate('bots.automations.agent.thisComputer', 'this computer')
      : host
  )
  const except = rule.except?.map((id) =>
    id === AGENT_TRIGGER_SELF ? translate('bots.automations.agent.itself', 'this bot') : id
  )
  return [
    ...phrase(
      rule.states?.map((state) => agentStateLabel(state)),
      (states) =>
        translate('bots.automations.agent.states', 'still {{states}} after 30 seconds', { states })
    ),
    ...phrase(hosts, (names) =>
      translate('bots.automations.agent.hosts', 'on {{hosts}}', { hosts: names })
    ),
    ...phrase(rule.projects, (projects) =>
      translate('bots.automations.agent.projects', 'in project {{projects}}', { projects })
    ),
    ...phrase(rule.paths, (folders) =>
      translate('bots.automations.agent.folders', 'under {{folders}}', { folders })
    ),
    ...phrase(rule.titles, (titles) =>
      translate('bots.automations.agent.titles', 'titled {{titles}}', { titles })
    ),
    ...phrase(rule.agents, (agents) =>
      translate('bots.automations.agent.agents', 'running {{agents}}', { agents })
    ),
    ...phrase(rule.kinds, (kinds) =>
      translate('bots.automations.agent.kinds', 'type {{kinds}}', { kinds })
    ),
    ...phrase(rule.owners, (bots) =>
      translate('bots.automations.agent.owners', 'working for {{bots}}', { bots })
    ),
    ...phrase(rule.items, (items) =>
      translate('bots.automations.agent.items', 'on item {{items}}', { items })
    ),
    ...phrase(except, (sessions) =>
      translate('bots.automations.agent.except', 'except {{sessions}}', { sessions })
    )
  ]
}
