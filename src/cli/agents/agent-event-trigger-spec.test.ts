import { expect, it } from 'vitest'

import {
  formatAutomationEventTrigger,
  parseAutomationEventTrigger
} from '../automations/automation-event-trigger-spec'

it('saves the same rule from its own printed form', () => {
  const spec =
    'agent.status state=waiting,blocked host="*,Build server" title="a, b" item=3 except=me'
  const rule = parseAutomationEventTrigger(spec)
  expect(rule).toMatchObject({ source: 'agent', states: ['blocked', 'waiting'], except: ['me'] })
  expect(parseAutomationEventTrigger(formatAutomationEventTrigger(rule))).toEqual(rule)
})

it.each([
  ['agent.status in=/a wher=x', 'host='],
  ['agent.opened state=waiting', 'agent.opened takes host=, project=, in='],
  ['agent.status state=sleeping', 'state='],
  ['agent.status host=a host=b', 'one value']
])('refuses %s', (spec, says) => {
  expect(() => parseAutomationEventTrigger(spec)).toThrow(says)
})
