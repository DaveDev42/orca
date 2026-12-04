import AsyncStorage from '@react-native-async-storage/async-storage'

// The phone's on-device dictation switches (Voice settings, "On-device dictation (trial)"). Phone-only: the shell
// reads them at every prewarm and start and reports the values to the page with the start, which traces them.
export const ON_DEVICE_SPEECH_SWITCH_NAMES = ['prewarm', 'push', 'fastFinish', 'hints'] as const

export type OnDeviceSpeechSwitchName = (typeof ON_DEVICE_SPEECH_SWITCH_NAMES)[number]

export type OnDeviceSpeechSwitches = Record<OnDeviceSpeechSwitchName, boolean>

// Prewarm, push and fast finish change timing only, and each falls back to today's path on its own. Hints change what
// the recognizer hears, unmeasured for Korean, where term lists have hurt Whisper; off until Dave turns it on.
export const DEFAULT_ON_DEVICE_SPEECH_SWITCHES: OnDeviceSpeechSwitches = {
  prewarm: true,
  push: true,
  fastFinish: true,
  hints: false
}

const KEY_PREFIX = 'orca:onDeviceSpeech.'

let cached: OnDeviceSpeechSwitches | null = null

export function readStoredSwitch(raw: string | null, fallback: boolean): boolean {
  return raw === 'on' ? true : raw === 'off' ? false : fallback
}

export async function loadOnDeviceSpeechSwitches(): Promise<OnDeviceSpeechSwitches> {
  if (cached !== null) {
    return cached
  }
  try {
    const pairs = await AsyncStorage.multiGet(
      ON_DEVICE_SPEECH_SWITCH_NAMES.map((name) => KEY_PREFIX + name)
    )
    const loaded = { ...DEFAULT_ON_DEVICE_SPEECH_SWITCHES }
    for (const [key, raw] of pairs) {
      const name = ON_DEVICE_SPEECH_SWITCH_NAMES.find((known) => KEY_PREFIX + known === key)
      if (name !== undefined) {
        loaded[name] = readStoredSwitch(raw, DEFAULT_ON_DEVICE_SPEECH_SWITCHES[name])
      }
    }
    // A save during the read wins over what the read found.
    cached ??= loaded
    return cached
  } catch {
    return DEFAULT_ON_DEVICE_SPEECH_SWITCHES
  }
}

export async function saveOnDeviceSpeechSwitch(
  name: OnDeviceSpeechSwitchName,
  on: boolean
): Promise<void> {
  cached = { ...(cached ?? (await loadOnDeviceSpeechSwitches())), [name]: on }
  await AsyncStorage.setItem(KEY_PREFIX + name, on ? 'on' : 'off')
}

/** Test seam. */
export function resetOnDeviceSpeechSwitchesForTests(): void {
  cached = null
}
