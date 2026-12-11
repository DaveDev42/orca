import * as Clipboard from 'expo-clipboard'
import { copyableAudioTrace } from '../platform/audio-capture/audio-trace-hub'

// Long-press on the version: copies the native audio trace (state and route lines, no audio) as a fallback for when
// the desktop did not receive it. The native audio seam installs the trace source, so load it first.
export async function copyAudioTrace(): Promise<string> {
  await import('../platform/audio-capture/native-audio-device')
  const text = copyableAudioTrace()
  if (text === null) {
    return 'No audio trace in this build.'
  }
  await Clipboard.setStringAsync(text)
  return `Audio trace copied (${text.split('\n').length - 2} lines).`
}
