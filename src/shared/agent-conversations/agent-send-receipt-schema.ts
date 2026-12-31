import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AgentSendResult } from './agent-conversation-contracts'

function chatCheckpointShape() {
  return z.object({
    v: z.literal(1),
    kind: z.literal('chat'),
    orcaSessionId: z.string().min(1),
    chat: z.object({
      sessionId: z.string().min(1),
      operationId: z.string().min(1),
      fingerprint: z.string().min(1),
      commandFingerprint: z.string().min(1).optional(),
      epoch: z.string().min(1),
      fence: z.number()
    })
  })
}

function terminalCheckpointShape() {
  return z.object({
    v: z.literal(1),
    kind: z.literal('terminal'),
    orcaSessionId: z.string().min(1)
  })
}

/** What a send saves on its pending receipt before it calls the chat or types into the terminal. */
export const agentSendCheckpointSchema = lazyZodSchema(() =>
  z.union([chatCheckpointShape(), terminalCheckpointShape()])
)
export type AgentSendCheckpoint = z.infer<ReturnType<typeof chatCheckpointShape>>
export type AgentTerminalSendCheckpoint = z.infer<ReturnType<typeof terminalCheckpointShape>>

/** A completed send's stored answer. Not strict: the executor adds its own `mutation` field. */
export const agentSendResultSchema: z.ZodType<AgentSendResult> = lazyZodSchema(() =>
  z.union([
    z.object({
      status: z.literal('accepted'),
      receipt: z.union([
        chatCheckpointShape().extend({
          requestId: z.string().min(1),
          delivery: z.enum(['admitted_queued', 'admitted_submitted'])
        }),
        terminalCheckpointShape().extend({
          requestId: z.string().min(1),
          delivery: z.literal('typed')
        })
      ])
    }),
    z.object({ status: z.literal('refused'), code: z.string(), message: z.string() })
  ])
)
