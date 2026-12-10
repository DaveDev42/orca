import type { RefObject } from 'react'
import type { DictationState, VoiceSettings } from '../../../../shared/speech/speech-types'
import {
  desktopAutoStopSwitches,
  type DesktopAutoStopSwitches
} from '../../../../shared/speech/dictation/dictation-auto-stop-window'
import type { DictationSession } from './dictation-session-machine'
import { useDictationAutoStop } from './use-dictation-auto-stop'

export type DictationDesktopParityHooks = {
  sessionRef: RefObject<DictationSession>
  onSpeechEnd: (listener: () => void, silenceMs?: number) => () => void
  isHolding: () => boolean
  queuedSend: {
    queueAfterQuiet: (
      switches: Pick<DesktopAutoStopSwitches, 'autoSend' | 'terminalEnter'>
    ) => boolean
  }
  stop: () => Promise<void>
}

/** What the phone's dictation does that the desktop's does too, kept out of the session controller. */
export function useDictationDesktopParity(
  phase: DictationState,
  /** The mic is open; during a slow engine start, words are already being kept. */
  captureLive: boolean,
  voice: VoiceSettings | undefined,
  hooks: DictationDesktopParityHooks
): void {
  // A pause ends a tap-started dictation; the switches decide whether what it heard is also sent.
  useDictationAutoStop(
    phase === 'listening' || (phase === 'starting' && captureLive),
    voice,
    hooks.onSpeechEnd,
    hooks.isHolding,
    () => {
      if (!hooks.queuedSend.queueAfterQuiet(desktopAutoStopSwitches(voice))) {
        void hooks.stop()
      }
    }
  )
}

// Fork: DictationController takes the timing trace through this import to stay inside its line budget.
export { useDictationTimingTrace } from './use-dictation-timing-trace'
