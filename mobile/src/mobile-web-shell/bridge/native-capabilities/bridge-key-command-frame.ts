import * as z from 'zod'
import { versionSchema } from '../protocol/bridge-frame-fields'
import { BRIDGE_KEY_COMMAND_FRAME, BridgeKeyCommandIdSchema } from './bridge-key-commands'

/** Shell to page: one press of a chord the page claimed. Sent only to a page granted key commands. */
export const keyCommandFrameSchema = z.object({
  v: versionSchema,
  type: z.literal(BRIDGE_KEY_COMMAND_FRAME),
  id: BridgeKeyCommandIdSchema
})
