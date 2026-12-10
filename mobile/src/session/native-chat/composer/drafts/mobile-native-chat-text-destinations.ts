import { useSyncExternalStore } from 'react'
import type { MobileDictationDraftWriter } from '../../../../dictation/mobile-dictation-away-insert'
import type { MobileDictationAnchor } from '../../../../dictation/mobile-dictation-text-insertion'

// Read when dictation starts: where its text will land and how to put it there.
export type MobileNativeChatTextDestination = {
  scope: string | null
  /** The question its draft answers, if any. */
  question?: string | null
  anchor: MobileDictationAnchor | null
  writer?: MobileDictationDraftWriter
  insert: (text: string) => boolean | void
}
export const MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX = 'native-chat-ask:'
/** Dictation aimed at a question card's typed answer, so the card stays up instead of folding for the composer. */
export const isMobileNativeChatAskScope = (scope: string): boolean =>
  scope.startsWith(MOBILE_NATIVE_CHAT_ASK_SCOPE_PREFIX)
/** Scope prefix of a plain text field's dictation target. */
export const MOBILE_FIELD_DICTATION_SCOPE_PREFIX = 'field-dictation:'
/** A field that holds its own text: once it is gone, a draft under its scope is read by nobody. */
export const isMobileFieldOnlyDictationScope = (scope: string): boolean =>
  scope.startsWith(MOBILE_FIELD_DICTATION_SCOPE_PREFIX) || isMobileNativeChatAskScope(scope)
const textDestinations = new Map<string, () => MobileNativeChatTextDestination>()
let focusedScope: string | null = null
// Where the running (or last) dictation was captured to land, for surfaces that hold still while it runs.
let capturedScope: string | null = null
const capturedScopeListeners = new Set<() => void>()
export function registerMobileNativeChatTextDestination(
  scope: string,
  capture: () => MobileNativeChatTextDestination
): () => void {
  textDestinations.set(scope, capture)
  return () => {
    if (textDestinations.get(scope) === capture) {
      textDestinations.delete(scope)
    }
  }
}
export function focusMobileNativeChatTextDestination(scope: string): void {
  focusedScope = scope
}
/** A field's mic aims the dictation it starts at the field, then gives the target back to whatever
 *  held it, so a field that stays mounted (a hidden sheet) never catches a later mic's words. */
export function claimMobileNativeChatTextDestination(scope: string): () => void {
  const previous = focusedScope
  focusedScope = scope
  return () => {
    if (focusedScope === scope) {
      focusedScope = previous
    }
  }
}
// A closed field gives up the dictation target, so the next one falls back to the chat on screen.
export function blurMobileNativeChatTextDestination(scope: string): void {
  if (focusedScope === scope) {
    focusedScope = null
  }
}
export function captureMobileNativeChatTextDestination():
  | MobileNativeChatTextDestination
  | undefined {
  const destination = focusedScope ? textDestinations.get(focusedScope)?.() : undefined
  if (capturedScope !== (destination?.scope ?? null)) {
    capturedScope = destination?.scope ?? null
    capturedScopeListeners.forEach((listener) => listener())
  }
  return destination
}
/** Whether the dictation last started was captured by a field whose scope passes `matches`. */
export function useMobileNativeChatDictationCaptured(matches: (scope: string) => boolean): boolean {
  const read = (): boolean => capturedScope !== null && matches(capturedScope)
  return useSyncExternalStore(
    (listener) => {
      capturedScopeListeners.add(listener)
      return () => {
        capturedScopeListeners.delete(listener)
      }
    },
    read,
    read
  )
}
