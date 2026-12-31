/** Conversations deleted for good: their chat or provider session IDs, or their transcript files. */
export type DeletedConversations = {
  sessionIds: readonly string[]
  transcriptPaths: readonly string[]
}

let forget: ((deleted: DeletedConversations) => void) | null = null
/** Deleted before the recorder opened, such as by a sweep at startup. */
let unheard: DeletedConversations[] = []

export function noteConversationsDeleted(deleted: Partial<DeletedConversations>): void {
  const { sessionIds = [], transcriptPaths = [] } = deleted
  if (sessionIds.length === 0 && transcriptPaths.length === 0) {
    return
  }
  if (forget) {
    forget({ sessionIds, transcriptPaths })
  } else {
    unheard.push({ sessionIds, transcriptPaths })
  }
}

export function onConversationsDeleted(
  listener: (deleted: DeletedConversations) => void
): () => void {
  forget = listener
  const missed = unheard
  unheard = []
  missed.forEach(listener)
  return () => {
    if (forget === listener) {
      forget = null
    }
  }
}
