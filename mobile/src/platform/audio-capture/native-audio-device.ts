import {
  addExpoTwoWayAudioEventListener,
  audioLog,
  getAudioTrace,
  initialize,
  markAudioState,
  requestMicrophonePermissionsAsync,
  speechFeed,
  tearDown,
  toggleRecording
} from '@orca/expo-two-way-audio'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { BRIDGE_AUDIO_INTERRUPTIONS } from '../../mobile-web-shell/bridge/native-capabilities/bridge-audio-verbs'
import { createMicrophoneScreenLock } from './microphone-screen-lock'
import type { NativeAudioEngine } from './native-audio'
import { audioTraceHub, installAudioTraceSource } from './audio-trace-hub'

// Isolate device imports so tests can inject engines without loading a device-only JSI binding.

// initialize() accepts no rate: both engines produce fixed 16 kHz, so report the actual rate instead of silently accepting another.
export const NATIVE_AUDIO_DEVICE_SAMPLE_RATE = 16_000

const MICROPHONE_SCREEN_LOCK_TAG = 'orca-microphone'

// Share one wake lock for the one microphone; native and bridge capture must not use independently releasable tags.
export const nativeMicrophoneScreenLock = createMicrophoneScreenLock(
  { activate: activateKeepAwakeAsync, deactivate: deactivateKeepAwake },
  MICROPHONE_SCREEN_LOCK_TAG
)

// The native trace ring is what gets shipped to the connected desktop; JavaScript only keeps a cursor per host.
installAudioTraceSource({ read: getAudioTrace, mark: markAudioState })

// The moments worth shipping the audio trace after, and how long after: long enough for the lines the moment itself
// provokes (the stop cue, the route settling, the session release) to land in the ring first.
const AUDIO_TRACE_FLUSH_DELAY_MS = {
  released: 2_500,
  'start-failed': 1_500
} as const

export type AudioTraceCheckpoint = keyof typeof AUDIO_TRACE_FLUSH_DELAY_MS

export function requestAudioTraceFlush(kind: AudioTraceCheckpoint): void {
  try {
    audioTraceHub.request(kind, AUDIO_TRACE_FLUSH_DELAY_MS[kind])
  } catch {
    // Shipping the trace is best effort.
  }
}

function readInterruption(data: string): (typeof BRIDGE_AUDIO_INTERRUPTIONS)[number] | null {
  return BRIDGE_AUDIO_INTERRUPTIONS.find((kind) => kind === data) ?? null
}

export const nativeAudioDeviceEngine: NativeAudioEngine = {
  requestPermission: async () => {
    const permission = await requestMicrophonePermissionsAsync()
    // Permission refusal has the same page outcome whether or not the OS allows another prompt.
    return permission.granted ? 'granted' : permission.canAskAgain ? 'undetermined' : 'denied'
  },
  open: async (sampleRate) => {
    const opened = sampleRate === NATIVE_AUDIO_DEVICE_SAMPLE_RATE && (await initialize())
    if (!opened) {
      requestAudioTraceFlush('start-failed')
    }
    return { opened, sampleRate: NATIVE_AUDIO_DEVICE_SAMPLE_RATE }
  },
  begin: () => toggleRecording(true),
  end: () => {
    toggleRecording(false)
    tearDown()
    requestAudioTraceFlush('released')
  },
  log: audioLog,
  screenLock: nativeMicrophoneScreenLock,
  onMicrophoneData: (handler) =>
    addExpoTwoWayAudioEventListener('onMicrophoneData', (event) => {
      const raw = event.data
      handler(raw instanceof Uint8Array ? raw : new Uint8Array(raw))
    }),
  feedSpeech: (bytes) => speechFeed(bytes),
  onInterruption: (handler) =>
    addExpoTwoWayAudioEventListener('onAudioInterruption', (event) => {
      // Ignore unknown engine interruption kinds instead of forwarding a value the page cannot describe.
      const kind = readInterruption(event.data)
      if (kind !== null) {
        handler(kind)
      }
    })
}
