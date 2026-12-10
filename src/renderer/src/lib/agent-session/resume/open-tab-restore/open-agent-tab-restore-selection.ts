import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { normalizeAgentProviderSession } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type {
  OpenAgentTabRestoreSession,
  OpenAgentTabRestoreTrigger
} from '../../../../../../shared/agent-session/lifecycle/resume/open-agent-tab-restore-status'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../../../../shared/workspace-layout/stable-pane-id'

/** Agents whose resume names the session in its command line, so a live process can be found by id. */
export const OPEN_TAB_RESTORE_AGENTS: ReadonlySet<string> = new Set(['claude'])

export type OpenAgentTabRestoreCandidate = {
  record: SleepingAgentSessionRecord
  paneKey: string
  tabId: string
  worktreeId: string
  agent: string
  sessionId: string
  host: string
  transcriptPath?: string
}

/** `local`, `wsl:<distro>`, or why the pane's agent cannot be resumed from here. */
export type OpenAgentTabRestoreHost = { host: string } | { excluded: string }

export type OpenAgentTabRestoreSelectionInput = {
  records: Readonly<Record<string, SleepingAgentSessionRecord | undefined>>
  openTabIdsByWorktree: Readonly<Record<string, readonly { id: string }[] | undefined>>
  hostOf: (record: SleepingAgentSessionRecord) => OpenAgentTabRestoreHost
  trigger: OpenAgentTabRestoreTrigger
  /** A wsl-reconnect run covers only the distro that came back. */
  distro?: string
}

export type OpenAgentTabRestoreSelection = {
  candidates: OpenAgentTabRestoreCandidate[]
  skipped: { candidate: OpenAgentTabRestoreCandidate; reason: string }[]
}

function recordTabId(record: SleepingAgentSessionRecord): string | null {
  return (
    record.tabId ??
    parsePaneKey(record.paneKey)?.tabId ??
    parseLegacyNumericPaneKey(record.paneKey)?.tabId ??
    null
  )
}

/** Quit and live checkpoints are what a launch or a lost WSL pane leaves; a slept pane was the user's choice. */
function isInvoluntaryStopRecord(record: SleepingAgentSessionRecord): boolean {
  return record.origin === 'quit' || record.origin === 'live'
}

/** Every open tab's agent, whatever workspace is active; closed tabs and explicit sleep stay as they are. */
export function selectOpenAgentTabRestoreCandidates(
  input: OpenAgentTabRestoreSelectionInput
): OpenAgentTabRestoreSelection {
  const bySession = new Map<string, OpenAgentTabRestoreCandidate>()
  const skipped: OpenAgentTabRestoreSelection['skipped'] = []
  const wantedDistro = input.distro?.trim().toLowerCase()
  for (const [paneKey, record] of Object.entries(input.records)) {
    if (!record || !OPEN_TAB_RESTORE_AGENTS.has(record.agent) || !isInvoluntaryStopRecord(record)) {
      continue
    }
    const tabId = recordTabId(record)
    const openTabs = input.openTabIdsByWorktree[record.worktreeId] ?? []
    if (!tabId || !openTabs.some((tab) => tab.id === tabId)) {
      continue
    }
    const sessionId = normalizeAgentProviderSession(record.providerSession)?.id
    if (!sessionId) {
      continue
    }
    const host = input.hostOf(record)
    const candidate: OpenAgentTabRestoreCandidate = {
      record,
      paneKey,
      tabId,
      worktreeId: record.worktreeId,
      agent: record.agent,
      sessionId,
      host: 'host' in host ? host.host : 'excluded',
      ...(record.providerSession.transcriptPath
        ? { transcriptPath: record.providerSession.transcriptPath }
        : {})
    }
    if (
      input.trigger === 'wsl-reconnect' &&
      candidate.host.toLowerCase() !== `wsl:${wantedDistro ?? ''}`
    ) {
      continue
    }
    if ('excluded' in host) {
      skipped.push({ candidate, reason: host.excluded })
      continue
    }
    const previous = bySession.get(sessionId)
    if (!previous) {
      bySession.set(sessionId, candidate)
      continue
    }
    // One session resumes in one pane: the newest record names the pane it last ran in.
    const keepNew = record.capturedAt > previous.record.capturedAt
    skipped.push({ candidate: keepNew ? previous : candidate, reason: 'duplicate-session' })
    if (keepNew) {
      bySession.set(sessionId, candidate)
    }
  }
  return { candidates: [...bySession.values()], skipped }
}

export function restoreSessionEntry(
  candidate: OpenAgentTabRestoreCandidate,
  outcome: OpenAgentTabRestoreSession['outcome'],
  at: Date,
  reason?: string
): OpenAgentTabRestoreSession {
  return {
    paneKey: candidate.paneKey,
    tabId: candidate.tabId,
    worktreeId: candidate.worktreeId,
    agent: candidate.agent,
    sessionId: candidate.sessionId,
    host: candidate.host,
    ...(candidate.transcriptPath ? { transcriptPath: candidate.transcriptPath } : {}),
    outcome,
    ...(reason ? { reason } : {}),
    at: at.toISOString()
  }
}
