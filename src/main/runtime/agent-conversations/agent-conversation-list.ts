import type {
  AgentConversationRow,
  AgentListResult
} from '../../../shared/agent-conversations/agent-conversation-contracts'
import type { AgentStatusState } from '../../../shared/agent-status/contracts/agent-status-types'
import type {
  RuntimeWorktreeAgentRow,
  RuntimeWorktreePsResult
} from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import { structuredAgentSessionIdFromTabId } from '../../../shared/agent-session/view/structured-agent-session-tab-id'
import { resolveLineageRunningSession } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import type { ResolvedAgentConversation } from './agent-conversation-address'
import { connectionEvidenceHostId } from '../workspaces/process-listing/runtime-worktree-summary-paths'
import { runtimeWorktreeAgentRowNames } from '../workspaces/process-listing/runtime-worktree-agent-rows'
import type { TerminalRecordsPart } from '../terminal/records/terminal-records-part'
import type { PaneAgentsPart } from '../agent-session/status/pane-agents-part'
import type { RuntimeOrchestrationSenderNames } from '../orchestration/mailbox/senders/runtime-orchestration-sender-names'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { SavedSessionsPart } from '../workspaces/session-hosts/saved-sessions-part'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { parseWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'
import type { RuntimeParts } from '../parts/runtime-part-list'
import type { RuntimeHostPart } from '../construction/runtime-host-part'
import type { RuntimeStore } from '../construction/runtime-store-contract'

// Listing reads every workspace's open agents, so no workspace page may hide one.
const AGENT_LIST_WORKTREE_LIMIT = 10_000

export async function listAgentConversations(
  runtime: { parts: Pick<RuntimeParts, 'overview' | 'agents'> },
  filter: { worktreeId?: string; state?: AgentStatusState } = {}
): Promise<AgentListResult> {
  return projectAgentConversationList(
    await runtime.parts.overview.getWorktreePs(
      AGENT_LIST_WORKTREE_LIMIT,
      true,
      false,
      filter.worktreeId,
      { agentInventory: true }
    ),
    filter,
    (paneKey) =>
      runtime.parts.agents.agentOrchestrationProjection.getForPaneKey(paneKey)?.dispatchId
  )
}

/** `worktree.ps` agent rows as one flat list of chats and terminal agents, oldest state first. */
function projectAgentConversationList(
  ps: RuntimeWorktreePsResult,
  filter: { worktreeId?: string; state?: AgentStatusState } = {},
  dispatchOf: (paneKey: string) => string | undefined = () => undefined
): AgentListResult {
  const agents: AgentConversationRow[] = []
  for (const worktree of ps.worktrees) {
    if (filter.worktreeId && worktree.worktreeId !== filter.worktreeId) {
      continue
    }
    for (const row of worktree.agents) {
      if (filter.state && row.state !== filter.state) {
        continue
      }
      // A chat's pane key leads with its tab id.
      const kind = structuredAgentSessionIdFromTabId(row.paneKey) === null ? 'terminal' : 'chat'
      const dispatchId = dispatchOf(row.paneKey)
      agents.push({
        orcaSessionId: row.orcaSessionId ?? null,
        kind,
        agent: row.agentType,
        state: row.state,
        ...(row.mainAgent ? { mainAgentState: row.mainAgent.state } : {}),
        ...(row.workingMode ? { workingMode: row.workingMode } : {}),
        worktreeId: worktree.worktreeId,
        workspace: worktree.displayName,
        ...(worktree.repo && worktree.workspaceKind !== 'folder-workspace'
          ? { repo: worktree.repo }
          : {}),
        ...(worktree.hostId ? { hostId: worktree.hostId } : {}),
        ...(worktree.path ? { path: worktree.path } : {}),
        ...(dispatchId ? { dispatchId } : {}),
        paneKey: row.paneKey,
        ...(kind === 'terminal' && row.hasLivePty && row.address
          ? { terminalHandle: row.address }
          : {}),
        title: agentConversationTitle(row),
        lastAssistantMessage: row.lastAssistantMessage,
        updatedAt: row.updatedAt
      })
    }
  }
  return {
    agents,
    truncated: ps.truncated,
    ...(ps.hostScope ? { hostScope: ps.hostScope } : {})
  }
}

/** A listed agent's title: its conversation's name, else its orchestration names. */
function agentConversationTitle(
  names: Pick<RuntimeWorktreeAgentRow, 'taskTitle' | 'displayName'> & {
    conversationName?: string | null
  }
): string | null {
  return names.conversationName ?? names.displayName ?? names.taskTitle
}

type AgentRowRuntime = {
  parts: {
    host: Pick<RuntimeHostPart, 'store'>
    records: Pick<
      TerminalRecordsPart,
      | 'getTerminalHandleForPaneKey'
      | 'getTerminalPtyIdForHandle'
      | 'getLivePtyIdForPaneKey'
      | 'hasLiveTerminalForPaneKey'
    >
    agents: Pick<PaneAgentsPart, 'agentOrchestrationProjection'>
    mail: { orchestrationSenderNames: Pick<RuntimeOrchestrationSenderNames, 'agentRowNamer'> }
    sessions: Pick<SavedSessionsPart, 'getWorkspaceLabel'>
  }
}

type PlacedStatus = AgentStatusIpcPayload & { worktreeId: string }

/** Where one resolved conversation is open now, from its own keyed status rows: never a listing
 *  of every workspace. A closed chat or a terminal agent with no live or sleeping pane has none. */
export async function agentConversationPlaces(
  runtime: AgentRowRuntime,
  resolved: ResolvedAgentConversation
): Promise<AgentConversationRow[]> {
  // One describer per show, as one `worktree.ps` pass names its rows.
  const describe = agentStatusRowDescriber(runtime)
  return (await agentConversationStatuses(resolved)).map((status) => describe(status, resolved))
}

/** Lists status rows one by one as `agent.list` lists them all, with one reader of names. */
export function agentStatusRowDescriber(
  runtime: AgentRowRuntime
): (
  status: PlacedStatus,
  identity: Pick<AgentConversationRow, 'orcaSessionId' | 'kind'>
) => AgentConversationRow {
  const { records, agents, sessions, mail, host } = runtime.parts
  const name = mail.orchestrationSenderNames.agentRowNamer()
  return (status, { orcaSessionId, kind }) => {
    const { worktreeId } = status
    // The place's own host, from the row's connection evidence, so a same-id workspace on
    // another host never lends its name.
    const hostId = connectionEvidenceHostId(status.connectionId)
    // By pane, not by terminal: a worker that is a chat has none.
    const orchestration = agents.agentOrchestrationProjection.getForPaneKey(status.paneKey)
    const parent = orchestration?.parentPaneKey
      ? agentHookServer.getPublicStatusSnapshotForPane(orchestration.parentPaneKey)[0]
      : undefined
    const terminalHandle =
      kind === 'terminal' && records.hasLiveTerminalForPaneKey(status.paneKey)
        ? records.getTerminalHandleForPaneKey(status.paneKey)
        : null
    const title = agentConversationTitle(
      runtimeWorktreeAgentRowNames(
        namingSource(status, records),
        orchestration,
        parent && { tabId: tabOf(parent) },
        name
      )
    )
    const path = workspacePath(worktreeId, host.store)
    return {
      orcaSessionId,
      kind,
      agent: status.agentType ?? null,
      state: status.state,
      ...(status.mainAgent ? { mainAgentState: status.mainAgent.state } : {}),
      ...(status.workingMode ? { workingMode: status.workingMode } : {}),
      worktreeId,
      ...(sessions.getWorkspaceLabel(worktreeId, hostId) ?? { workspace: worktreeId }),
      hostId,
      ...(path ? { path } : {}),
      ...(orchestration ? { dispatchId: orchestration.dispatchId } : {}),
      paneKey: status.paneKey,
      ...(terminalHandle ? { terminalHandle } : {}),
      title,
      lastAssistantMessage: status.lastAssistantMessage ?? null,
      updatedAt: status.evidenceObservedAt ?? status.receivedAt
    }
  }
}

/** What an agent row is named by. */
export function namingSource(
  status: PlacedStatus,
  records: Pick<TerminalRecordsPart, 'getTerminalPtyIdForHandle' | 'getLivePtyIdForPaneKey'>
) {
  return {
    paneKey: status.paneKey,
    tabId: tabOf(status),
    worktreeId: status.worktreeId,
    // Many rows name no handle; without the terminal, a title its program set would be missed.
    ptyId:
      (status.terminalHandle ? records.getTerminalPtyIdForHandle(status.terminalHandle) : null) ??
      records.getLivePtyIdForPaneKey(status.paneKey) ??
      undefined,
    agentType: status.agentType ?? null,
    providerSessionId: status.providerSession?.id
  }
}

function tabOf(status: { paneKey: string; tabId?: string }): string | undefined {
  return status.tabId ?? parsePaneKey(status.paneKey)?.tabId
}

function workspacePath(
  worktreeId: string,
  store: Pick<RuntimeStore, 'getFolderWorkspace'> | null
): string | undefined {
  const folder = parseWorkspaceKey(worktreeId)
  return folder?.type === 'folder'
    ? store?.getFolderWorkspace(folder.folderWorkspaceId)?.folderPath
    : splitWorktreeIdForFilesystem(worktreeId)?.worktreePath
}

/** The conversation's own status rows, one per place it is open now: none when it isn't open. */
async function agentConversationStatuses(resolved: ResolvedAgentConversation) {
  let paneKeys: string[]
  if (resolved.kind === 'chat') {
    // A chat's status row is keyed by the session that runs its conversation now.
    const running = resolveLineageRunningSession(resolved.store, resolved.record.sessionId)
    paneKeys = running.kind === 'here' ? [chatPaneKey(running.sessionId)] : []
  } else {
    // Sleeping panes too, as `agent list` lists them.
    paneKeys = (
      (await agentHookServer.terminalAgentPlaces(resolved.orcaSessionId, {
        includeSleeping: true
      })) ?? []
    ).map((place) => place.paneKey)
  }
  return paneKeys.flatMap((paneKey) =>
    agentHookServer.getPublicStatusSnapshotForPane(paneKey).flatMap((status) => {
      const { worktreeId } = status
      const ours =
        resolved.kind === 'chat'
          ? status.structuredHost !== undefined
          : status.orcaSessionId === resolved.orcaSessionId
      return worktreeId && ours ? [{ ...status, worktreeId }] : []
    })
  )
}
