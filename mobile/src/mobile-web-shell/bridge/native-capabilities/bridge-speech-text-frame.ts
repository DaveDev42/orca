import * as z from 'zod'
import { versionSchema } from '../protocol/bridge-frame-fields'
import { BRIDGE_SPEECH_TEXT_FRAME, speechReadResultSchema } from './bridge-speech-verbs'

// The live recognizer's text or failure, as read answers it. Sent only to a page granted the speech session extensions.
export const speechTextFrameSchema = z.object({
  v: versionSchema,
  type: z.literal(BRIDGE_SPEECH_TEXT_FRAME),
  ...speechReadResultSchema.shape
})
