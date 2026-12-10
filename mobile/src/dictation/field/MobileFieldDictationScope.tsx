import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Platform, View } from 'react-native'
import { usePathname } from 'expo-router'
import { useMobileScreenDictation } from '../../session/use-mobile-screen-dictation'
import { useMobileDictationLive, useDictationComputerName } from '../use-mobile-dictation-live'
import { MobileDictationSetupSheet } from '../setup/MobileDictationSetupSheet'
import { TransientToast, useTransientToast } from '../../components/feedback/TransientToast'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { useRpcClientContext } from '../../transport/connection/client-context'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MobileNativeChatComposerMic } from '../../session/native-chat/composer/dictation/MobileNativeChatComposerMic'
import {
  MobileScreenMicContext,
  registerMobileFieldMicControl,
  type MobileScreenMic
} from './mobile-screen-mic-context'

// Every plain field in the host's pages draws the chat's mic.
registerMobileFieldMicControl(MobileNativeChatComposerMic)

const noTerminal = () => Promise.resolve(false)
const nothingPending = () => Promise.resolve(true)
const noChatText = () => {}

/** The host's client as already opened by the page in front, read without opening one, so this
 *  scope never holds a connection the screens would have let go. */
function useOpenedHostClient(hostId: string) {
  const ctx = useRpcClientContext()
  const [state, setState] = useState<ConnectionState>(
    () => ctx.getKnownState(hostId) ?? 'disconnected'
  )
  useEffect(() => {
    setState(ctx.getKnownState(hostId) ?? 'disconnected')
    return ctx.subscribeHostState(hostId, setState)
  }, [ctx, hostId])
  const client = ctx.getAllClients().find((entry) => entry.hostId === hostId)?.client ?? null
  return { client, state }
}
// The page has one client for its one host, and taking it holds nothing; natively a hold would.
const useScopeHostClient = Platform.OS === 'web' ? useHostClient : useOpenedHostClient

/** Every text field of a host's pages that has no screen dictation of its own (a session's, a
 *  group room's, a shared agent's) dictates with this one: the page's one dictation, aimed at the
 *  field whose mic started it. Always the same tree, so the host's stack under it never remounts. */
export function MobileFieldDictationScope({
  hostId = '',
  children
}: {
  hostId: string | undefined
  children: ReactNode
}): React.JSX.Element {
  const { client, state } = useScopeHostClient(hostId)
  const router = useRouteHandoff()
  const pathname = usePathname()
  const toast = useTransientToast()
  const [showSetup, setShowSetup] = useState(false)
  const [dictationMode, setDictationMode] = useState<string | undefined>('toggle')
  const [enabled, setEnabled] = useState(true)
  const activeHandleRef = useRef<string | null>(null)
  const routeContextRef = useRef<{ readonly handle: string } | null>(null)
  // No chat of its own: the words go only to the field whose mic started the dictation.
  const showNativeChatRef = useRef(true)
  const computerName = useDictationComputerName(hostId)
  const screen = useMobileScreenDictation(
    {
      hostId,
      worktreeId: '',
      client,
      connState: state,
      activeHandle: null,
      activeHandleRef,
      showDictationSetup: showSetup,
      setShowDictationSetup: setShowSetup,
      dictationRouteContextRef: routeContextRef,
      flushPendingLiveInputBeforeExternalSend: nothingPending,
      canSend: false,
      showToast: toast.showToast,
      router,
      dictationMode,
      setDictationMode,
      setDictationEnabled: setEnabled
    },
    {
      showNativeChat: true,
      showNativeChatRef,
      chatComposerScopeKey: null,
      setChatComposerText: noChatText
    },
    noTerminal,
    {
      key: JSON.stringify(['field', hostId]),
      name: 'h',
      title: computerName ?? '',
      paneKey: undefined,
      // The page it started on, so the pill reopens the field that gets the words.
      href: pathname
    }
  )
  const { dictation } = screen
  const live = useMobileDictationLive(dictation, screen.cancelDictation, hostId)
  const micActive = dictation.isStarting || dictation.isRecording
  const { handleDictationToggle, handleDictationPressIn, handleDictationPressOut } = screen
  const insets = useSafeAreaInsets()
  const mic = useMemo<MobileScreenMic>(
    () => ({
      live,
      control: MobileNativeChatComposerMic,
      onMicPress: enabled ? handleDictationToggle : undefined,
      micActive,
      micStarting: dictation.isStarting,
      micProcessing: dictation.isProcessing,
      dictationMode,
      onMicPressIn: handleDictationPressIn,
      onMicPressOut: handleDictationPressOut
    }),
    [
      live,
      enabled,
      handleDictationToggle,
      micActive,
      dictation.isStarting,
      dictation.isProcessing,
      dictationMode,
      handleDictationPressIn,
      handleDictationPressOut
    ]
  )
  return (
    <>
      <MobileScreenMicContext.Provider value={hostId ? mic : null}>
        {children}
      </MobileScreenMicContext.Provider>
      <View pointerEvents="box-none">
        <TransientToast message={toast.message} bottomInset={insets.bottom} />
      </View>
      <MobileDictationSetupSheet
        visible={showSetup && hostId !== ''}
        client={client}
        onClose={screen.closeDictationSetup}
        onReady={screen.closeDictationSetup}
      />
    </>
  )
}
