import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AGENT_STATUS_STATES } from '../agent-status/contracts/agent-status-types'
import {
  AGENT_CHANGES_MAX_MS,
  AGENT_READ_MAX_LIMIT,
  AGENT_WAIT_MAX_MS
} from '../agent-conversations/agent-conversation-contracts'
import {
  AGENT_EVENTS_PAGE_MAX,
  AGENT_EVENTS_WAIT_MAX_MS,
  AGENT_OWNERS_MAX
} from '../agent-conversations/events/agent-event-contracts'
import { isOrchestrationRetryRequestId } from '../orchestration/orchestration-retry-request-id'
import { requiredString } from './rpc-param-primitives'

// Not strict: a newer CLI's filters must not break an older host's list.
export const AgentListParams = lazyZodSchema(() =>
  z.object({
    worktreeId: z.string().min(1).optional(),
    state: z.enum(AGENT_STATUS_STATES).optional()
  })
)

export const AgentChangesParams = lazyZodSchema(() =>
  z.object({
    cursor: z.string().max(200).optional(),
    timeoutMs: z.number().int().positive().max(AGENT_CHANGES_MAX_MS).optional()
  })
)

/** With `after`, the events that follow it, waiting up to `waitMs` for one. With `since`, the events
 *  from that time on. With neither, the newest ones, before `before` when given. Oldest first. */
export const AgentEventsParams = lazyZodSchema(() =>
  z.object({
    after: z
      .object({ record: z.string().max(100), seq: z.number().int().nonnegative() })
      .optional(),
    since: z.number().optional(),
    before: z.number().int().positive().optional(),
    limit: z.number().int().nonnegative().max(AGENT_EVENTS_PAGE_MAX).optional(),
    waitMs: z.number().int().positive().max(AGENT_EVENTS_WAIT_MAX_MS).optional()
  })
)

export const AgentOwnersParams = lazyZodSchema(() =>
  z.object({
    sessions: z
      .array(
        z.object({
          /** Runs on this host, so its pane and chat are this host's own. */
          here: z.boolean(),
          paneKey: z.string().max(500),
          orcaSessionId: z.string().max(200).nullable().optional(),
          dispatchId: z.string().max(200).optional()
        })
      )
      .max(AGENT_OWNERS_MAX)
  })
)

export const AgentShowParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID')
  })
)

export const AgentReadParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID'),
    limit: z.number().int().positive().max(AGENT_READ_MAX_LIMIT).optional()
  })
)

export const AgentSendParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID'),
    text: requiredString('Missing message text'),
    /** Steer the running turn instead of queueing behind it. */
    now: z.boolean().optional()
  })
)

export const AgentWaitParams = lazyZodSchema(() =>
  z.object({
    requestId: z
      .string()
      .refine(
        isOrchestrationRetryRequestId,
        'The receipt is the request ID `orca agent send` printed'
      ),
    timeoutMs: z.number().int().positive().max(AGENT_WAIT_MAX_MS).optional()
  })
)

export const AgentRequestsParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID')
  })
)

/** The caller's own session and pane, so it can't stop or close itself by its ID. */
const callerIds = () => z.array(z.string().max(500)).max(8).optional()

export const AgentStopParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID'),
    dismissRequest: z.boolean().optional(),
    callerIds: callerIds()
  })
)

export const AgentCloseParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing agent ID'),
    force: z.boolean().optional(),
    callerIds: callerIds()
  })
)
