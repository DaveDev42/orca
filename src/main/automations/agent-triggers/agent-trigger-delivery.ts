// Turning an owed run into one, at most so many an hour; what the cap skips stays in the history.
import { randomUUID } from 'node:crypto'
import { AGENT_TRIGGER_RUNS_PER_HOUR } from '#shared/automation-agent-triggers'
import type { AutomationRunEvent } from '#shared/automation-event-triggers'
import { automationRunFailure } from '#shared/automations/history/automation-run-failure-copy'
import type { ReadonlyAutomationRun } from '#shared/automations/history/automation-run'
import type { EventRunOptions, EventStartGate } from '../automation-trigger-runs'
import type { PendingAgentRun } from './agent-trigger-state'

const HOUR_MS = 60 * 60_000

export type AgentTriggerDeliveryDeps = {
  runs(automationId: string): readonly ReadonlyAutomationRun[]
  runForEvent(
    automationId: string,
    event: AutomationRunEvent,
    options?: EventRunOptions
  ): Promise<unknown>
  /** Told once when an automation reaches its hourly cap. */
  capReached(automationId: string): void
  now(): number
  runsPerHour?: number
}

/** Settles once the automation has the event: as a run, a fold, a skip, or not at all if it is gone. */
export async function deliverAgentRun(
  deps: AgentTriggerDeliveryDeps,
  automationId: string,
  { event, lost }: PendingAgentRun
): Promise<void> {
  if (lost) {
    await deps.runForEvent(automationId, event, { skip: automationRunFailure('sessionEventsLost') })
    return
  }
  const inLastHour = (at: number) => at > deps.now() - HOUR_MS
  const eventRuns = () =>
    deps
      .runs(automationId)
      .filter((run) => run.trigger === 'event' && run.event?.source === 'agent')
  let capped = false
  const cap: EventStartGate = {
    // Asked in the automation's lane, so two events can't both take the last place.
    reserve: async () => {
      const started = eventRuns().filter(
        (run) => !run.status.startsWith('skipped_') && inLastHour(run.createdAt)
      )
      capped = started.length >= (deps.runsPerHour ?? AGENT_TRIGGER_RUNS_PER_HOUR)
      return capped ? { refused: true } : { event, runId: randomUUID() }
    },
    created: () => {}
  }
  await deps.runForEvent(automationId, foldable(deps.runs(automationId), event), cap)
  if (!capped) {
    return
  }
  const told = eventRuns().some(
    (run) =>
      run.errorCode === 'sessionEventsHourlyCap' &&
      inLastHour(Math.max(run.createdAt, run.lastOccurrenceAt ?? 0))
  )
  await deps.runForEvent(automationId, event, {
    skip: automationRunFailure('sessionEventsHourlyCap')
  })
  if (!told) {
    deps.capReached(automationId)
  }
}

/** A run whose agent already has its prompt would swallow the session's next event unread. */
function foldable(
  runs: readonly ReadonlyAutomationRun[],
  event: AutomationRunEvent
): AutomationRunEvent {
  const { subject, ...own } = event
  return runs.some((run) => run.status === 'dispatched' && run.event?.subject === subject)
    ? own
    : event
}
