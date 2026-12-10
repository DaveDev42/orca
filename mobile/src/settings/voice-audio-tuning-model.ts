import type { AudioTunableName, AudioTunables } from '@orca/expo-two-way-audio'

// The phone's dictation audio switches (iOS, Orca Dave): each row names a native tunable, its default (build 1035's
// behaviour) and the switch it depends on. A change applies from the next recording.
export type AudioTuningRow = {
  name: AudioTunableName
  titleKey: string
  title: string
  subtitleKey: string
  subtitle: string
  defaultValue: boolean
  /** Shown but not changeable while this other switch is off. */
  requires?: AudioTunableName
}

export const AUDIO_TUNING_ROWS: readonly AudioTuningRow[] = [
  {
    name: 'vpOnHandsFree',
    titleKey: 'settings.voiceAudioTuning.vpOnHandsFreeTitle',
    title: 'Voice processing on the car mic',
    subtitleKey: 'settings.voiceAudioTuning.vpOnHandsFreeSubtitle',
    subtitle:
      'Lets the Voice Isolation mic mode work over Bluetooth hands-free. Older builds made the car switch between call and media several times with it on.',
    defaultValue: false
  },
  {
    name: 'vpBeforeActivation',
    titleKey: 'settings.voiceAudioTuning.vpBeforeActivationTitle',
    title: 'Set it up before connecting',
    subtitleKey: 'settings.voiceAudioTuning.vpBeforeActivationSubtitle',
    subtitle:
      'Turns voice processing on before the car link opens, so everything is decided in one step. Off: after the link has settled.',
    defaultValue: false,
    requires: 'vpOnHandsFree'
  },
  {
    name: 'vpOnOtherInputs',
    titleKey: 'settings.voiceAudioTuning.vpOnOtherInputsTitle',
    title: 'Voice processing on other mics',
    subtitleKey: 'settings.voiceAudioTuning.vpOnOtherInputsSubtitle',
    subtitle: 'Noise suppression and automatic level for the phone and wired mics.',
    defaultValue: true
  },
  {
    name: 'phoneMicWithHandsFree',
    titleKey: 'settings.voiceAudioTuning.phoneMicTitle',
    title: 'Use the phone mic in the car',
    subtitleKey: 'settings.voiceAudioTuning.phoneMicSubtitle',
    subtitle:
      'Records with the phone mic while Bluetooth hands-free is connected: the car stays on media and music keeps playing.',
    defaultValue: false
  },
  {
    name: 'zeroInputFallback',
    titleKey: 'settings.voiceAudioTuning.zeroFallbackTitle',
    title: 'Switch to the phone mic on silence',
    subtitleKey: 'settings.voiceAudioTuning.zeroFallbackSubtitle',
    subtitle:
      'When the car mic delivers pure silence for the first second, this recording continues on the phone mic.',
    defaultValue: false
  }
]

/** Saved values over the defaults, for a native module that may not know every switch yet. */
export function audioTuningValues(saved: Partial<AudioTunables> | null): AudioTunables {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
  const values = {} as AudioTunables
  for (const row of AUDIO_TUNING_ROWS) {
    values[row.name] = saved?.[row.name] ?? row.defaultValue
  }
  return values
}

export function audioTuningRowDisabled(row: AudioTuningRow, values: AudioTunables): boolean {
  return row.requires !== undefined && !values[row.requires]
}

/** Whether the mic mode row should carry the hint: a mode is known and it is not Voice Isolation. */
export function microphoneModeNeedsHint(modes: { preferred: string } | null): boolean {
  return modes !== null && modes.preferred !== 'voiceIsolation'
}
