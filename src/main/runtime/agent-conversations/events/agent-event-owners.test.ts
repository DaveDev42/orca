import { expect, it } from 'vitest'
import { agentSessionConversationView } from '#shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '#shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { testOrcaSessionId } from '#shared/agent-session/identity/orca-session-address-test-fixture'
import { formatOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
import { chatPaneKey } from '#shared/agent-session/view/structured-agent-session-projection'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { createBotChatTreeIndex } from '../../../bots/chat-tree/bot-chat-tree-index'
import { BotItemsStore } from '../../../bots/items/bot-items-store'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { agentOwners } from './agent-event-owners'

it('names the bot and items of its chat and of a worker on another server, and nobody else', async () => {
  const db = new OrchestrationDb(':memory:')
  const items = BotItemsStore.open(':memory:')
  const bot = makeTestBot({ id: 'bot-1', name: 'Helper' })
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const chat = testOrcaSessionId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: chat }))
  const record = agentSessionConversationView({
    ...base,
    location: { ...base.location, workspaceId: home }
  })
  const lineage = {}
  const index = createBotChatTreeIndex({
    bots: () => [bot],
    records: () => ({
      getRecord: (id: string) => (id === chat ? record : null),
      listRecords: () => [record],
      conversationCount: () => 1,
      lineageRevision: () => lineage,
      latestClearedFrom: () => null,
      onRecordsChanged: () => () => {}
    }),
    db: () => db,
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    inputs: () => ({ bot, workspaceId: home, links: [], automationById: new Map(), runs: [] }),
    changed: () => {}
  })
  const { id: dispatchId } = db.dispatches.createDispatchContext({
    taskId: db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Work' }).id,
    creator: { kind: 'session', orcaSessionId: chat },
    assigneeHandle: formatOrcaSessionAddress(
      testOrcaSessionId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    ),
    maxDepth: 10
  })
  const author = { kind: 'bot', botId: bot.id, chatId: chat } as const
  const item = (title: string) => {
    const { uid } = items.add(
      {
        ownerBotId: bot.id,
        chatId: chat,
        source: { kind: 'home', title: null },
        title,
        status: 'working',
        links: []
      },
      author
    )
    return { uid, number: items.get(uid)!.number }
  }
  const worked = item('Worked on')
  const other = item('Only discussed')
  items.linkStartedWorker(worked.uid, dispatchId, author)
  const runtime = {
    parts: {
      bots: {
        records: { list: () => [bot] },
        botChatTreeIndex: index,
        botItems: { existingStore: async () => items }
      },
      chatHost: { ensureStructuredAgentSessionHost: async () => ({}) },
      orchestration: { getOrchestrationDb: () => db }
    }
  }
  const elsewhere = { here: false, paneKey: chatPaneKey(chat) }
  try {
    const { sessions } = await agentOwners(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
      runtime as unknown as Parameters<typeof agentOwners>[0],
      [{ ...elsewhere, dispatchId }, { ...elsewhere, here: true }, elsewhere]
    )
    const owner = { id: 'bot-1', name: 'Helper' }
    expect(sessions[0]).toEqual({ owner, items: [worked.number] })
    expect(sessions[1]?.owner).toEqual(owner)
    expect(sessions[1]?.items?.toSorted()).toEqual([worked.number, other.number].toSorted())
    // A pane key means nothing on a computer it is not from.
    expect(sessions[2]).toEqual({})
  } finally {
    index.dispose()
    items.dispose()
    db.close()
  }
})
