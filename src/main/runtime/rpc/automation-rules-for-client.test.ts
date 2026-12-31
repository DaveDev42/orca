import { expect, it } from 'vitest'
import { AUTOMATION_AGENT_EVENTS_RUNTIME_CAPABILITY } from '#shared/automations/automation-runtime-capabilities'
import { automationForClient } from './automation-rules-for-client'

it('hides session event rules from a client that throws on their source', () => {
  const automation = { on: [{ source: 'agent' }, { source: 'slack' }] }
  expect(automationForClient(automation, { clientCapabilities: [] }).on).toEqual([
    { source: 'slack' }
  ])
  const clientCapabilities = [AUTOMATION_AGENT_EVENTS_RUNTIME_CAPABILITY]
  expect(automationForClient(automation, { clientCapabilities })).toBe(automation)
})
