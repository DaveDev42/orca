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
