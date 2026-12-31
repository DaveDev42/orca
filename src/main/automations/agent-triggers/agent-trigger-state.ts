// Where each automation left off in each host's record of session events, and the runs it still owes.
// A run is owed from its event until the automation has it, so a restart or a dropped server loses none.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import type { AutomationRunEvent } from '#shared/automation-event-triggers'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { writeSecureFileAsync } from '#shared/secure-storage/secure-file-async-write'
import { isPlainRecord } from '#shared/validation/plain-record'
import { getDataFile } from '../../persistence/loading-store/user-data-path'

/** A run owed for a session, once `dueAt` has passed with the session still matching. */
export type PendingAgentRun = {
  paneKey: string
  dueAt: number
  event: AutomationRunEvent
  /** The rule's events were lost, so it starts nothing and the history says so. */
  lost?: true
}

export type AgentTriggerPlace = { record: string; seq: number; pending: PendingAgentRun[] }

/** By automation ID, then by host key. */
export type AgentTriggerState = Record<string, Record<string, AgentTriggerPlace>>

const SavedEvent = lazyZodSchema(() =>
  z.custom<AutomationRunEvent>(
    (value) =>
      isPlainRecord(value) &&
      value.source === 'agent' &&
      typeof value.event === 'string' &&
      typeof value.key === 'string' &&
      typeof value.triggerId === 'string' &&
      typeof value.occurredAt === 'number'
  )
)

const SavedState = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    automations: z.record(
      z.string(),
      z.record(
        z.string(),
        z.object({
          record: z.string(),
          seq: z.number().int().nonnegative(),
          pending: z.array(
            z.object({
              paneKey: z.string(),
              dueAt: z.number(),
              event: SavedEvent,
              lost: z.literal(true).optional()
            })
          )
        })
      )
    )
  })
)

export const agentTriggerStatePath = (): string =>
  join(dirname(getDataFile()), 'orca-agent-triggers.json')

export async function readAgentTriggerState(): Promise<AgentTriggerState> {
  try {
    const parsed = SavedState.safeParse(JSON.parse(await readFile(agentTriggerStatePath(), 'utf8')))
    if (parsed.success) {
      return parsed.data.automations
    }
  } catch {
    // Nothing saved yet, or unreadable: start from now.
  }
  return {}
}

/** Private, since it quotes session titles. */
export async function writeAgentTriggerState(automations: AgentTriggerState): Promise<boolean> {
  try {
    const contents = `${JSON.stringify({ version: 1, automations })}\n`
    return await writeSecureFileAsync(agentTriggerStatePath(), contents, { durable: 'compatible' })
  } catch (error) {
    console.warn('[agent-triggers] could not save where session events were left off', error)
    return false
  }
}
