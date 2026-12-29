import { randomUUID } from 'node:crypto'
import {
  AGENT_CHANGES_DEFAULT_MS,
  AGENT_CHANGES_MAX_MS,
  type AgentChangesResult
} from '#shared/agent-conversations/agent-conversation-contracts'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import type { PaneAgentsPart } from '../agent-session/status/pane-agents-part'
import type { RuntimeHostPart } from '../construction/runtime-host-part'

export type AgentStatusChangesRuntime = {
  parts: {
    host: Pick<RuntimeHostPart, 'subscribeAgentStatusRowChanges'>
    agents: Pick<PaneAgentsPart, 'readAgentStatusOfPanes'>
  }
}

type StatusChangeTracker = {
  /** Names this process's count, so a cursor from before a restart never looks current. */
  epoch: string
  revision: number
  signatures: Map<string, string>
  waiters: Set<() => void>
}

const trackers = new WeakMap<AgentStatusChangesRuntime, StatusChangeTracker>()

/** What a watcher tells a person about; tool calls and heartbeats inside one turn leave it the same. */
function changeSignature(rows: readonly AgentStatusIpcPayload[]): string {
  return JSON.stringify(
    rows.map((row) => [
      row.state,
      row.stateStartedAt,
      row.turnStartedAt,
      row.turnEndedAt,
      row.mainAgent?.state,
      row.workingMode,
      row.orcaSessionId
    ])
  )
}

/** One listener per runtime for its lifetime, started by the first watcher. Chats and terminal
 *  agents commit to the same status rows, so one count covers both. */
function trackerFor(runtime: AgentStatusChangesRuntime): StatusChangeTracker {
  const existing = trackers.get(runtime)
  if (existing) {
    return existing
  }
  const tracker: StatusChangeTracker = {
    epoch: randomUUID(),
    revision: 0,
    signatures: new Map(),
    waiters: new Set()
  }
  trackers.set(runtime, tracker)
  runtime.parts.host.subscribeAgentStatusRowChanges?.((paneKey) => {
    const rows = runtime.parts.agents
      .readAgentStatusOfPanes([paneKey])
      .filter((row) => row.paneKey === paneKey)
    const next = rows.length > 0 ? changeSignature(rows) : undefined
    // A pane first seen here may have had this status before; one extra wake beats a missed one.
    if (next !== undefined && tracker.signatures.get(paneKey) === next) {
      return
    }
    if (next === undefined) {
      tracker.signatures.delete(paneKey)
    } else {
      tracker.signatures.set(paneKey, next)
    }
    tracker.revision += 1
    for (const wake of tracker.waiters) {
      wake()
    }
  })
  return tracker
}

/** Answers at once unless `cursor` is this host's current one; then on the next change, or
 *  unchanged at the deadline or when the caller leaves. */
export async function waitForAgentStatusChange(
  runtime: AgentStatusChangesRuntime,
  request: { cursor?: string; timeoutMs?: number },
  signal?: AbortSignal
): Promise<AgentChangesResult> {
  const tracker = trackerFor(runtime)
  const cursor = (): string => `${tracker.epoch}:${tracker.revision}`
  if (request.cursor === cursor() && !signal?.aborted) {
    const timeoutMs = Math.min(request.timeoutMs ?? AGENT_CHANGES_DEFAULT_MS, AGENT_CHANGES_MAX_MS)
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        tracker.waiters.delete(finish)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      tracker.waiters.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }
  const current = cursor()
  return { cursor: current, changed: request.cursor !== current }
}
