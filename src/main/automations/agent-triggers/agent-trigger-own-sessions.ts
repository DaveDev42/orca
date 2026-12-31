// Sessions that must never start an automation: its bot's own chats, and work its own runs started.
import type { AgentEventAgent } from '#shared/agent-conversations/events/agent-event-contracts'
import { structuredAgentSessionIdOfTab } from '#shared/agent-session/view/structured-agent-session-tab'
import {
  isFinalAutomationRunStatus,
  type ReadonlyAutomationRun
} from '#shared/automations/history/automation-run'
import { botOfHomeWorkspace } from '#shared/bots/workspaces/bot-homes'
import { parsePaneKey } from '#shared/workspace-layout/stable-pane-id'
import { isBotOwnChat } from '../../bots/chats/bot-own-chat'
import { lineageAncestors } from '../../bots/items/bot-item-dispatch-facts'
import { createChatOrcaSessionIdResolver } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AgentTriggerListener } from './agent-trigger-match'

const MAX_WORKER_DEPTH = 20

export type OwnSessionTest = (
  automation: AgentTriggerListener['automation'],
  agent: AgentEventAgent,
  here: boolean
) => boolean

export function ownSessionTest(runtime: {
  parts: Pick<OrcaRuntimeService['parts'], 'bots' | 'orchestration' | 'commands'>
}): OwnSessionTest {
  const { bots, orchestration, commands } = runtime.parts
  const chatRoot = createChatOrcaSessionIdResolver()
  return ({ id, botId }, agent, here) =>
    (here && isOwnChat(agent, botId)) || startedByRunOf(id, agent.dispatchId)

  function isOwnChat(agent: AgentEventAgent, botId: string): boolean {
    if (botOfHomeWorkspace(bots.records.list(), agent.worktreeId)?.id !== botId) {
      return false
    }
    if (!agent.dispatchId) {
      return true
    }
    // A worker can run in the bot's home, and the bot's own chat can work for another bot.
    const tabId = parsePaneKey(agent.paneKey)?.tabId
    const chat = tabId ? structuredAgentSessionIdOfTab(tabId) : null
    const records = chat ? readAgentSessionRecordStore() : null
    const record = chat ? records?.getRecord(chat) : null
    return Boolean(
      record && records && isBotOwnChat(record, orchestration.getOrchestrationDb(), records)
    )
  }

  /** Follows a worker up through the workers that started it to the chat of one of the runs. */
  function startedByRunOf(automationId: string, dispatchId: string | undefined): boolean {
    if (!dispatchId) {
      return false
    }
    const db = orchestration.getOrchestrationDb()
    const automation = commands.automations.list().find((entry) => entry.id === automationId)
    const runs = commands.automations.listRuns(automationId).filter((run) => run.chatSessionId)
    let above: string | null = dispatchId
    for (let depth = 0; above && depth < MAX_WORKER_DEPTH; depth += 1) {
      const chain = lineageAncestors(db, above)
      const links = db.dispatchLinks.listDispatchLinksByIds(chain)
      const byRun = links.some(({ creatorOrcaSessionId, startedAt }) =>
        runs.some(
          (run) =>
            creatorOrcaSessionId !== null &&
            chatRoot(run.chatSessionId ?? '') === chatRoot(creatorOrcaSessionId) &&
            // A chat of the run's own is all the run; in a shared one only what it did while it ran.
            (automation?.bot?.runsIn === 'new' || ranDuring(run, startedAt))
        )
      )
      if (byRun) {
        return true
      }
      above =
        db.dispatches.getDispatchContextById(chain.at(-1) ?? above)?.creator_dispatch_id ?? null
    }
    return false
  }
}

function ranDuring(run: ReadonlyAutomationRun, at: number): boolean {
  const ended = isFinalAutomationRunStatus(run.status)
    ? (run.usage?.collectedAt ?? run.createdAt)
    : Number.POSITIVE_INFINITY
  // Dispatch times are kept to the second.
  return at >= run.createdAt - 1_000 && at <= ended
}
