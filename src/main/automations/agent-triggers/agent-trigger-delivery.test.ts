import { expect, it } from 'vitest'
import type { AutomationRunEvent } from '#shared/automation-event-triggers'
import type { ReadonlyAutomationRun } from '#shared/automations/history/automation-run'
import type { EventRunOptions } from '../automation-trigger-runs'
import { deliverAgentRun, type AgentTriggerDeliveryDeps } from './agent-trigger-delivery'

it('caps the runs an hour, records what it skips and tells once', async () => {
  const runs: ReadonlyAutomationRun[] = []
  let now = 10_000_000
  let told = 0
  const add = (event: AutomationRunEvent, status: string, errorCode?: string) =>
    runs.push({ trigger: 'event', event, status, errorCode, createdAt: now } as never)
  const deps: AgentTriggerDeliveryDeps = {
    runs: () => runs,
    runForEvent: async (_id, event, options?: EventRunOptions) => {
      if (options && 'skip' in options) {
        add(event, 'skipped_missed', options.skip.errorCode)
      } else if (
        options &&
        'reserve' in options &&
        'runId' in (await options.reserve({} as never))
      ) {
        add(event, 'completed')
      }
    },
    capReached: () => (told += 1),
    now: () => now,
    runsPerHour: 2
  }
  const deliver = (key: string) =>
    deliverAgentRun(deps, 'a', {
      paneKey: key,
      dueAt: now,
      event: { triggerId: 'r', source: 'agent', event: 'status', key, occurredAt: now }
    })
  for (const key of ['1', '2', '3', '4']) {
    await deliver(key)
  }
  const skipped = runs.filter((run) => run.errorCode === 'sessionEventsHourlyCap')
  expect([runs.length, skipped.length, told]).toEqual([4, 2, 1])
  now += 61 * 60_000
  await deliver('5')
  expect(runs.at(-1)?.status).toBe('completed')
})
