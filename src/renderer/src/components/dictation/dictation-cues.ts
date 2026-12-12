// Short tones when a dictation starts and stops, with the phone's character: a 150 ms 880 Hz start and a softer
// 80 ms 660 Hz stop, each with a short linear fade so it does not click. The mic's echo cancellation keeps the
// tone out of what is transcribed, and the pause detector skips the first 400 ms anyway.

export type DictationCue = 'start' | 'stop'

export const DICTATION_CUE_TONES: Record<
  DictationCue,
  { frequency: number; seconds: number; gain: number }
> = {
  start: { frequency: 880, seconds: 0.15, gain: 0.12 },
  stop: { frequency: 660, seconds: 0.08, gain: 0.06 }
}

const FADE_SHARE = 0.2

type CueAudioContext = Pick<AudioContext, 'currentTime' | 'destination' | 'state' | 'resume'> & {
  createOscillator: () => OscillatorNode
  createGain: () => GainNode
}

let context: CueAudioContext | null = null

/** Plays one cue; never throws, since a missed tone must not fail the dictation. */
export function playDictationCue(
  cue: DictationCue,
  createContext: () => CueAudioContext = () => new AudioContext()
): void {
  try {
    context ??= createContext()
    const audio = context
    if (audio.state === 'suspended') {
      void audio.resume().catch(() => undefined)
    }
    const { frequency, seconds, gain } = DICTATION_CUE_TONES[cue]
    const start = audio.currentTime
    const fade = seconds * FADE_SHARE
    const oscillator = audio.createOscillator()
    const envelope = audio.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(frequency, start)
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(gain, start + fade)
    envelope.gain.setValueAtTime(gain, start + seconds - fade)
    envelope.gain.linearRampToValueAtTime(0, start + seconds)
    oscillator.connect(envelope)
    envelope.connect(audio.destination)
    oscillator.start(start)
    oscillator.stop(start + seconds)
    oscillator.addEventListener('ended', () => {
      oscillator.disconnect()
      envelope.disconnect()
    })
  } catch {
    // No audio output, or the context could not start.
  }
}

/** For tests: forget the shared context. */
export function resetDictationCueContext(): void {
  context = null
}
