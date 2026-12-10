import { subscribeMirroredKey } from './mirrored-storage-keys'
import {
  parseSessionViewOverrides,
  sessionViewOverridesKey,
  type MobileSessionView
} from './session-view-preferences'

/** Overrides written for this workspace elsewhere on the phone, such as History's resume. */
export function subscribeSessionViewOverrides(
  hostId: string,
  worktreeId: string,
  listener: (stored: ReadonlyMap<string, MobileSessionView>) => void
): () => void {
  return subscribeMirroredKey(sessionViewOverridesKey(hostId, worktreeId), (value) =>
    listener(parseSessionViewOverrides(value))
  )
}

/** Takes only tabs this screen has no view for: its own picks, saved or pending, stay its own. */
export function withNewTabViewOverrides(
  current: ReadonlyMap<string, MobileSessionView>,
  stored: ReadonlyMap<string, MobileSessionView>
): Map<string, MobileSessionView> | null {
  const added = [...stored].filter(([tabId]) => !current.has(tabId))
  return added.length > 0 ? new Map([...current, ...added]) : null
}
