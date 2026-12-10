import {
  DEFAULT_ON_DEVICE_SPEECH_SWITCHES,
  type OnDeviceSpeechSwitchName
} from '../storage/on-device-speech-switches'

// The phone's on-device dictation switches as Voice settings shows them; defaults live with the storage.
export type OnDeviceSpeechSwitchRow = {
  name: OnDeviceSpeechSwitchName
  titleKey: string
  title: string
  subtitleKey: string
  subtitle: string
  defaultValue: boolean
}

const row = (
  name: OnDeviceSpeechSwitchName,
  title: string,
  subtitle: string
): OnDeviceSpeechSwitchRow => ({
  name,
  titleKey: `settings.onDeviceSpeech.${name}Title`,
  title,
  subtitleKey: `settings.onDeviceSpeech.${name}Subtitle`,
  subtitle,
  defaultValue: DEFAULT_ON_DEVICE_SPEECH_SWITCHES[name]
})

export const ON_DEVICE_SPEECH_SWITCH_ROWS: readonly OnDeviceSpeechSwitchRow[] = [
  row(
    'prewarm',
    'Prepare the recognizer ahead',
    "Loads the phone's recognizer when a mic shows or the field is tapped, so dictation starts at once. The mic and audio stay off until you press."
  ),
  row(
    'push',
    'Send words as they are heard',
    'Each recognized word reaches the screen right away instead of on the next check.'
  ),
  row(
    'fastFinish',
    'Finish without a long wait',
    'After you stop, waits at most 1.5 seconds for the final words, then keeps what was heard.'
  ),
  row(
    'hints',
    'Vocabulary hints to the recognizer',
    "Tells the phone's recognizer up to 100 terms from the computer's vocabulary. Apple documents the effect for the dictation model only."
  )
]
