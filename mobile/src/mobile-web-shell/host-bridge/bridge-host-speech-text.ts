import { BRIDGE_PROTOCOL_VERSION } from '../bridge/protocol/bridge-frame-fields'
import type { BridgeHostMessage } from '../bridge/protocol/bridge-envelope'
import {
  BRIDGE_SPEECH_SESSION_GRANT,
  BRIDGE_SPEECH_TEXT_FRAME,
  type BridgeSpeechRead
} from '../bridge/native-capabilities/bridge-speech-verbs'

/** The live recognizer's text as a frame, only to a page that declared the speech session extensions. */
export function createBridgeHostSpeechText(
  granted: readonly string[],
  send: (frame: BridgeHostMessage) => void,
  deliverable: () => boolean
): (read: BridgeSpeechRead) => boolean {
  return (read) => {
    if (!granted.includes(BRIDGE_SPEECH_SESSION_GRANT) || !deliverable()) {
      return false
    }
    send({ v: BRIDGE_PROTOCOL_VERSION, type: BRIDGE_SPEECH_TEXT_FRAME, ...read })
    return true
  }
}
