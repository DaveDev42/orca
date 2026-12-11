import { useRef, useState } from 'react'
import { Linking, Platform } from 'react-native'
import { useRouter } from 'expo-router'
import Constants from 'expo-constants'
import * as Clipboard from 'expo-clipboard'
import { copyableAudioTrace } from '../src/platform/audio-capture/audio-trace-hub'
import AboutScreen from '../src/settings/about-screen'
import { SettingsAppUpdateSection } from '../src/settings/settings-app-update-section'
import {
  CRASH_TEST_TAPS,
  MobileCrashTestSheet
} from '../src/diagnostics/crash/MobileCrashTestSheet'

// Read version and native build id from expo-constants to match app.json: iOS buildNumber and Android versionCode.
function getVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? '?.?.?'
  const build =
    Platform.OS === 'ios'
      ? Constants.expoConfig?.ios?.buildNumber
      : String(Constants.expoConfig?.android?.versionCode ?? '')
  return build ? `v${version} (${build})` : `v${version}`
}

// Long-press on the version: copies the native audio trace (state and route lines, no audio) as a fallback for when
// the desktop did not receive it. The native audio seam installs the trace source, so load it first.
async function copyAudioTrace(): Promise<string> {
  await import('../src/platform/audio-capture/native-audio-device')
  const text = copyableAudioTrace()
  if (text === null) {
    return 'No audio trace in this build.'
  }
  await Clipboard.setStringAsync(text)
  return `Audio trace copied (${text.split('\n').length - 2} lines).`
}

export default function NativeAboutRoute() {
  const router = useRouter()
  const versionTaps = useRef(0)
  const [crashTest, setCrashTest] = useState(false)
  return (
    <AboutScreen
      onBack={() => router.back()}
      openExternal={(url) => Linking.openURL(url)}
      versionLabel={getVersionLabel()}
      onVersionPress={() => {
        versionTaps.current += 1
        if (versionTaps.current >= CRASH_TEST_TAPS) {
          versionTaps.current = 0
          setCrashTest(true)
        }
      }}
      onCopyAudioTrace={copyAudioTrace}
    >
      <SettingsAppUpdateSection />
      <MobileCrashTestSheet visible={crashTest} onClose={() => setCrashTest(false)} />
    </AboutScreen>
  )
}
