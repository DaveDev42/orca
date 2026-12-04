import type { BridgeSpeechRead } from './bridge-speech-verbs'

// The page's end of the speech push lane: the shell's speechText frames go to whoever reads the live session. One
// recognizer per phone, so one set of listeners per page.
type Listener = (read: BridgeSpeechRead) => void

const listeners = new Set<Listener>()

export function deliverPushedSpeechText(read: BridgeSpeechRead): void {
  for (const listener of listeners) {
    listener(read)
  }
}

export function subscribePushedSpeechText(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
