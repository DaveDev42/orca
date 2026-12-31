import type {
  AgentEventOwnership,
  AgentOwnersResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import { structuredAgentSessionIdOfTab } from '#shared/agent-session/view/structured-agent-session-tab'
import { parsePaneKey } from '#shared/workspace-layout/stable-pane-id'
import { lineageAncestors } from '../../../bots/items/bot-item-dispatch-facts'
import { createChatOrcaSessionIdResolver } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { RuntimeParts } from '../../parts/runtime-part-list'

const OPEN_ITEMS_OF_ONE_CHAT = 100

export type OwnedSessionQuery = {
  /** Runs on this host; elsewhere only its Dispatch can name its bot here. */
  here: boolean
  paneKey: string
  dispatchId?: string
}

/** The bot of this host each session works for, and the items it works on: those its Dispatch was
 *  started for, or those open in the bot's chat. */
export async function agentOwners(
  runtime: { parts: Pick<RuntimeParts, 'bots' | 'chatHost' | 'orchestration'> },
  sessions: readonly OwnedSessionQuery[]
): Promise<AgentOwnersResult> {
  const { bots, chatHost, orchestration } = runtime.parts
  // Without its chats read, every session would look like nobody's.
  await chatHost.ensureStructuredAgentSessionHost()
  const all = bots.records.list().map(({ id, name }) => ({ id, name }))
  const index = bots.botChatTreeIndex
  if (!index?.readEveryBot()) {
    throw new Error('runtime_unavailable')
  }
  const db = orchestration.getOrchestrationDb()
  const items = await bots.botItems.existingStore()
  const chatRoot = createChatOrcaSessionIdResolver()
  const answers: AgentEventOwnership[] = []
  for (const { here, paneKey, dispatchId } of sessions) {
    const botId =
      (dispatchId ? index.botOfDispatch(dispatchId) : null) ??
      (here ? index.botOfPane(paneKey) : null)
    const owner = all.find((bot) => bot.id === botId)
    if (!owner || !items) {
      answers.push(owner ? { owner } : {})
      continue
    }
    const tabId = here ? parsePaneKey(paneKey)?.tabId : undefined
    const chat = tabId ? structuredAgentSessionIdOfTab(tabId) : null
    const uids = dispatchId
      ? await items.itemsLinking('dispatch', lineageAncestors(db, dispatchId))
      : []
    const linked = await Promise.all(uids.map((uid) => items.get(uid)))
    const discussed = chat
      ? (await items.openInChats(owner.id, [chatRoot(chat)], OPEN_ITEMS_OF_ONE_CHAT)).items
      : []
    const numbers = [...linked, ...discussed].flatMap((item) => (item ? [item.number] : []))
    answers.push({ owner, items: [...new Set(numbers)] })
  }
  return { sessions: answers, bots: all }
}
