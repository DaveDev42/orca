import type { PermissionResponse } from 'expo-modules-core'
import ExpoTwoWayAudioModule from './ExpoTwoWayAudioModule'

export async function initialize() {
  return await ExpoTwoWayAudioModule.initialize()
}

export function bypassVoiceProcessing(bypass: boolean) {
  return ExpoTwoWayAudioModule.bypassVoiceProcessing(bypass)
}

export function toggleRecording(val: boolean): boolean {
  return ExpoTwoWayAudioModule.toggleRecording(val)
}

export function isRecording(): boolean {
  return ExpoTwoWayAudioModule.isRecording()
}

// Writes one `[orca-audio] js: ...` line to the device log. Never throws and does nothing where the native module
// has no such function (web, Android, older binaries).
export function audioLog(message: string): void {
  try {
    ExpoTwoWayAudioModule.audioLog?.(message)
  } catch {
    // Logging is best effort.
  }
}

export function tearDown() {
  return ExpoTwoWayAudioModule.tearDown()
}

export function restart() {
  return ExpoTwoWayAudioModule.restart()
}

export async function getMicrophonePermissionsAsync(): Promise<PermissionResponse> {
  return ExpoTwoWayAudioModule.getMicrophonePermissionsAsync()
}

export async function requestMicrophonePermissionsAsync(): Promise<PermissionResponse> {
  return ExpoTwoWayAudioModule.requestMicrophonePermissionsAsync()
}

export function getMicrophoneModeIOS() {
  return ExpoTwoWayAudioModule.getMicrophoneModeIOS()
}

export function setMicrophoneModeIOS() {
  return ExpoTwoWayAudioModule.setMicrophoneModeIOS()
}

/** The phone's dictation audio switches, by short name (see ios/OrcaAudioTunables.swift). */
export type AudioTunableName =
  | 'vpOnHandsFree'
  | 'vpOnOtherInputs'
  | 'vpBeforeActivation'
  | 'phoneMicWithHandsFree'
  | 'zeroInputFallback'

export type AudioTunables = Record<AudioTunableName, boolean>

/** Null where the native module has no switches (web, Android, older binaries). */
export function getAudioTunables(): AudioTunables | null {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
    return (ExpoTwoWayAudioModule.getAudioTunables?.() as AudioTunables | undefined) ?? null
  } catch {
    return null
  }
}

export function setAudioTunable(name: AudioTunableName, value: boolean): boolean {
  try {
    return ExpoTwoWayAudioModule.setAudioTunable?.(name, value) === true
  } catch {
    return false
  }
}

export type MicrophoneModeName = 'standard' | 'wideSpectrum' | 'voiceIsolation' | string

/** Preferred and active system microphone mode; null where unavailable. */
export function getMicrophoneModes(): {
  preferred: MicrophoneModeName
  active: MicrophoneModeName
} | null {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
    const modes = ExpoTwoWayAudioModule.getMicrophoneModes?.() as
      | { preferred?: string; active?: string }
      | undefined
    return modes?.preferred
      ? { preferred: modes.preferred, active: modes.active ?? 'standard' }
      : null
  } catch {
    return null
  }
}

export function showMicrophoneModePicker(): void {
  try {
    ExpoTwoWayAudioModule.showMicrophoneModePicker?.()
  } catch {
    // Older binaries have no picker function.
  }
}

export type AudioTraceLine = {
  /** Wall-clock milliseconds on the phone. */
  ms: number
  /** The process-wide step number (`#N` in the device log). */
  step: number
  text: string
}

export type AudioTraceSnapshot = {
  /** One app launch; steps restart at 1 in a new boot. */
  boot: string
  lastStep: number
  /** Lines above the requested step that the ring had already dropped. */
  dropped: number
  lines: AudioTraceLine[]
}

// The native in-memory trace (last ~2000 `[orca-audio]` lines) after `afterStep`, oldest first. Null where the
// binary has no trace (web, Android, a build from before it) or the call throws.
export function getAudioTrace(afterStep: number, limit = 0): AudioTraceSnapshot | null {
  try {
    const snapshot = ExpoTwoWayAudioModule.getAudioTrace?.(afterStep, limit)
    return isAudioTraceSnapshot(snapshot) ? snapshot : null
  } catch {
    return null
  }
}

// Writes one line with the whole audio-session state, so a shipped trace starts from a known state.
export function markAudioState(label: string): void {
  try {
    ExpoTwoWayAudioModule.markAudioState?.(label)
  } catch {
    // Logging is best effort.
  }
}

function isAudioTraceSnapshot(value: unknown): value is AudioTraceSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  return (
    'boot' in value &&
    typeof value.boot === 'string' &&
    'lastStep' in value &&
    typeof value.lastStep === 'number' &&
    'lines' in value &&
    Array.isArray(value.lines)
  )
}
