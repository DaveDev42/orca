import { createElement, useEffect, useId, useLayoutEffect, useRef, type ComponentType } from 'react'
import { insertDictationText } from '../mobile-dictation-text-insertion'
import { MobileDictationLiveContext } from '../mobile-dictation-live-context'
import {
  blurMobileNativeChatTextDestination,
  claimMobileNativeChatTextDestination,
  registerMobileNativeChatTextDestination
} from '../../session/native-chat/composer/drafts/mobile-native-chat-text-destinations'
import {
  mobileFieldMicControl,
  useMobileScreenMic,
  type MobileFieldMicControlProps
} from './mobile-screen-mic-context'

/** Scope prefix of a plain text field's dictation target. */
export const MOBILE_FIELD_DICTATION_SCOPE_PREFIX = 'field-dictation:'

/**
 * Any text field's dictation: the screen's one dictation, aimed at this field when its mic starts
 * it. The words land through `insert` once heard; false means the field refused them (the screen
 * then keeps them on the clipboard). Returns the mic to draw beside the field, or undefined when
 * the screen has no dictation or `enabled` is false.
 */
export function useMobileFieldMic({
  enabled = true,
  insert,
  onCapture,
  disabled = false,
  scopePrefix = MOBILE_FIELD_DICTATION_SCOPE_PREFIX,
  control
}: {
  /** The mic button, for a field inside a chat; else the screen's. */
  control?: ComponentType<MobileFieldMicControlProps>
  enabled?: boolean
  insert: (text: string) => boolean | void
  /** When a dictation starts aimed here, before any words are heard. */
  onCapture?: () => void
  disabled?: boolean
  scopePrefix?: string
}): { scope: string; mic: React.JSX.Element | undefined } {
  const screen = useMobileScreenMic()
  const scope = `${scopePrefix}${useId()}`
  const insertRef = useRef(insert)
  const captureRef = useRef(onCapture)
  useLayoutEffect(() => {
    insertRef.current = insert
    captureRef.current = onCapture
  })
  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const unregister = registerMobileNativeChatTextDestination(scope, () => {
      captureRef.current?.()
      return { scope, anchor: null, insert: (text) => insertRef.current(text) }
    })
    return () => {
      unregister()
      blurMobileNativeChatTextDestination(scope)
    }
  }, [enabled, scope])
  const Control = control ?? screen?.control ?? mobileFieldMicControl()
  if (!enabled || !screen?.onMicPress || !Control) {
    return { scope, mic: undefined }
  }
  const busy =
    screen.micActive === true || screen.micStarting === true || screen.micProcessing === true
  // A start reads its target at once, so the field holds it only for that call; a tap that stops
  // or a held press's release leaves the target alone.
  const aimed = (run: (() => void) | undefined) => (): void => {
    if (!run) {
      return
    }
    if (busy) {
      run()
      return
    }
    const release = claimMobileNativeChatTextDestination(scope)
    try {
      run()
    } finally {
      release()
    }
  }
  // The registered or given mic component: a module-level component, the same each render.
  const button = createElement(Control, {
    onMicPress: aimed(screen.onMicPress),
    micActive: screen.micActive,
    micStarting: screen.micStarting,
    micProcessing: screen.micProcessing,
    dictationMode: screen.dictationMode,
    onMicPressIn: aimed(screen.onMicPressIn),
    onMicPressOut: screen.onMicPressOut,
    disabled
  })
  return {
    scope,
    mic:
      screen.live === undefined ? (
        button
      ) : (
        <MobileDictationLiveContext.Provider value={screen.live}>
          {button}
        </MobileDictationLiveContext.Provider>
      )
  }
}

/** A plain text field's mic: heard words go in at the end of its value, as typed. */
export function useMobileTextFieldMic({
  enabled = true,
  value,
  onChangeText,
  disabled,
  control
}: {
  control?: ComponentType<MobileFieldMicControlProps>
  enabled?: boolean
  value: string | undefined
  onChangeText: ((text: string) => void) | undefined
  disabled?: boolean
}): React.JSX.Element | undefined {
  const valueRef = useRef(value ?? '')
  useLayoutEffect(() => {
    valueRef.current = value ?? ''
  })
  return useMobileFieldMic({
    enabled: enabled && onChangeText !== undefined,
    disabled,
    control,
    insert: (text) => {
      if (!onChangeText) {
        return false
      }
      const next = insertDictationText(valueRef.current, text, null).text
      // The next words, heard before this render lands, go after these.
      valueRef.current = next
      onChangeText(next)
      return true
    }
  }).mic
}
