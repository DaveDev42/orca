import { dirname, join } from 'node:path'
import { structuredAgentSessionIdFromTabId } from '#shared/agent-session/view/structured-agent-session-tab-id'
import { isPaneSleepRecord } from '#shared/agent-session/lifecycle/agent-session-resume'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { parsePaneKey } from '#shared/workspace-layout/stable-pane-id'
import { getDataFile } from '../../../persistence/loading-store/user-data-path'
import { createChatOrcaSessionIdResolver } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { isSqliteCorruption } from '../../../sqlite/sqlite-read-failure'
import type { RuntimeParts } from '../../parts/runtime-part-list'
import { isOwnerFiled } from '../../terminal/records/pty-audience'
import { connectionEvidenceHostId } from '../../workspaces/process-listing/runtime-worktree-summary-paths'
import { agentStatusRowDescriber, namingSource } from '../agent-conversation-list'
import { onConversationsDeleted } from './agent-event-deletions'
import {
  AgentEventRecorder,
  type AgentEventReader,
  type AgentEventSource
} from './agent-event-recorder'
import { AgentEventStore, discardAgentEventRecord } from './agent-event-store'

type RecordingRuntime = {
  parts: Pick<RuntimeParts, 'host' | 'agents' | 'records' | 'mail' | 'sessions' | 'orchestration'>
}

type PlacedStatus = AgentStatusIpcPayload & { worktreeId: string }

const readers = new WeakMap<RuntimeParts['host'], AgentEventReader>()

/** This host's session event record; null where none could be opened. */
export function agentEventReader(runtime: {
  parts: Pick<RuntimeParts, 'host'>
}): AgentEventReader | null {
  return readers.get(runtime.parts.host) ?? null
}

/** Records this host's session status changes for as long as it runs; returns the stop. */
export function recordAgentEvents(
  runtime: RecordingRuntime,
  path = join(dirname(getDataFile()), 'agent-events.sqlite')
): () => void {
  const { host } = runtime.parts
  let recorder: AgentEventRecorder<PlacedStatus> | undefined
  let stopped = false
  const start = (): void => {
    if (!stopped) {
      recorder = new AgentEventRecorder(agentEventSource(runtime), AgentEventStore.open(path))
      readers.set(host, recorder)
    }
  }
  const failed = (error: unknown): void =>
    console.warn('[agent-events] could not open the session event record', error)
  try {
    start()
  } catch (error) {
    if (isSqliteCorruption(error)) {
      void discardAgentEventRecord(path).then(start).catch(failed)
    } else {
      failed(error)
    }
  }
  return () => {
    stopped = true
    readers.delete(host)
    recorder?.dispose()
  }
}

function agentEventSource(runtime: RecordingRuntime): AgentEventSource<PlacedStatus> {
  const { host, agents, mail, records, sessions, orchestration } = runtime.parts
  const statusOf = (paneKey: string): PlacedStatus | null => {
    const status = agents.readAgentStatusOfPanes([paneKey]).find((row) => row.paneKey === paneKey)
    return status && isOwnAgent(status) ? status : null
  }
  return {
    statusOf,
    statuses: () =>
      (host.getAgentStatusSnapshotFn?.() ?? []).flatMap((row) => statusOf(row.paneKey) ?? []),
    describer: () => {
      const describe = agentStatusRowDescriber(runtime)
      const chatRoot = createChatOrcaSessionIdResolver()
      return (status) => {
        const chat = chatSessionOf(status.paneKey)
        const {
          lastAssistantMessage: _private,
          hostId: _here,
          ...agent
        } = describe(status, {
          orcaSessionId: status.orcaSessionId ?? (chat ? chatRoot(chat) : null),
          kind: chat ? 'chat' : 'terminal'
        })
        return { agent, ids: { chat, provider: status.providerSession?.id ?? null } }
      }
    },
    namer: () => {
      const name = mail.orchestrationSenderNames.agentRowNamer()
      // A worker can share its parent's tab, whose name is not the worker's.
      return (status, last) => (last.dispatchId ? null : name(namingSource(status, records)))
    },
    isOpenWithoutStatus: (paneKey) => {
      const chat = chatSessionOf(paneKey)
      if (chat) {
        const store = readAgentSessionRecordStore()
        return (
          !store ||
          store.isSessionUnreadable?.(chat) === true ||
          (store.getRecord(chat) !== null &&
            (store.isSessionTabRetired?.(chat) !== true ||
              store.isSessionInBackground?.(chat) === true))
        )
      }
      const slept =
        sessions.getWorkspaceSessionForHost(LOCAL_EXECUTION_HOST_ID)
          ?.sleepingAgentSessionsByPaneKey?.[paneKey]
      return slept !== undefined && isPaneSleepRecord(slept)
    },
    onStatusChange: (listener) => host.subscribeAgentStatusRowChanges(listener),
    // Always idle: what it hears must not make every session write compare names for it.
    onNamesChange: (listener) =>
      orchestration.crewChanges.subscribeWithIdle(
        (facets) => {
          if (facets.has('names')) {
            listener()
          }
        },
        () => true
      ),
    onDeleted: onConversationsDeleted
  }
}

/** Agents this host runs itself: not one it reaches over SSH or another server, nor a teammate's. */
function isOwnAgent(status: AgentStatusIpcPayload): status is PlacedStatus {
  return (
    status.worktreeId !== undefined &&
    status.providerSessionOnly !== true &&
    connectionEvidenceHostId(status.connectionId) === LOCAL_EXECUTION_HOST_ID &&
    isOwnerFiled(status.worktreeId)
  )
}

function chatSessionOf(paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  return tabId ? structuredAgentSessionIdFromTabId(tabId) : null
}
