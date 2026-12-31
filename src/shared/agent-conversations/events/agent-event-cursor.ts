import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { LOCAL_EXECUTION_HOST_ID } from '../../execution-host/execution-host'
import type { AgentEventPosition } from './agent-event-contracts'

/** Where a reader is in each host's record, by `local` or saved server ID. Holds no filter. */
export type AgentEventPositions = Readonly<Record<string, AgentEventPosition>>

const Cursor = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    h: z.record(z.string(), z.tuple([z.string(), z.number().int().nonnegative()]))
  })
)

export function agentEventHostKey(environmentId: string | null): string {
  return environmentId ?? LOCAL_EXECUTION_HOST_ID
}

export function encodeAgentEventCursor(positions: AgentEventPositions): string {
  const h = Object.fromEntries(
    Object.entries(positions).map(([host, { record, seq }]) => [host, [record, seq]])
  )
  return Buffer.from(JSON.stringify({ v: 1, h })).toString('base64url')
}

/** Null when the text is not a cursor this version reads. */
export function decodeAgentEventCursor(cursor: string): AgentEventPositions | null {
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(cursor.trim(), 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const parsed = Cursor.safeParse(value)
  return parsed.success
    ? Object.fromEntries(
        Object.entries(parsed.data.h).map(([host, [record, seq]]) => [host, { record, seq }])
      )
    : null
}
