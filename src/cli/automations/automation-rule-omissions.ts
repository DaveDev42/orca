import type { AgentEventHostProblem, Automation } from '#shared/automations/automation-definition'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'

function hostWarning({ host, why }: AgentEventHostProblem): string {
  switch (why) {
    case 'off':
      return `Warning: session events from "${host}" are off on this computer, so nothing there starts it. A person can turn them on in Settings → Remote Orca Servers.`
    case 'missing':
      return `Warning: no one saved server matches "${host}" now, so nothing there starts it.`
    case 'too-old':
      return `Warning: "${host}" runs an Orca that can't report session events yet, so nothing there starts it. Update Orca on that host.`
  }
}

export type RuleWarnings = Pick<
  RpcResultByMethod['automation.create'],
  'hearingNotes' | 'omittedTriggerIds'
> & {
  /** Connector notes added to the listing by the CLI. */
  wontFire?: Record<string, string>
}

export function ruleWarnings(result: RuleWarnings, automation: Automation): string[] {
  const note = result.wontFire?.[automation.id]
  const hidden = result.hearingNotes?.[automation.id]
  const warnings = [...(note ? [note] : []), ...(hidden ? [`Warning: ${hidden}`] : [])]
  warnings.push(...(automation.agentEventHostProblems ?? []).map(hostWarning))
  const ids = result.omittedTriggerIds?.[automation.id]
  if (ids?.length) {
    const dropped = new Set(ids)
    const rules = (automation.on ?? []).flatMap((rule, index) =>
      dropped.has(rule.id) ? [`#${index + 1} ${rule.source}.${rule.event}`] : []
    )
    if (rules.length) {
      warnings.push(
        `Warning: this host cannot register ${rules.join(', ')} within the Orca Cloud limit. Pause or remove unused event rules, then check again.`
      )
    }
  }
  return warnings
}
