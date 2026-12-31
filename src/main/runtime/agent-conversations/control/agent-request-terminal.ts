import type { AgentRequest } from '#shared/agent-conversations/agent-control-contracts'
import { AGENT_STATUS_TOOL_INPUT_MAX_LENGTH } from '#shared/agent-status/contracts/agent-status-field-normalization'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { parseNativeChatApprovalEnvelope } from '#shared/native-chat/input/approvals/native-chat-approval-envelope'
import { parseAskFromStatus } from '#shared/native-chat/input/native-chat-ask'
import { threadPromptDigest } from '#shared/notifications/thread-snooze'
import type { WorkerApprovalPayload } from '#shared/orchestration/approvals/worker-approval-payload'
import type { RuntimeTerminalInteractiveWait } from '#shared/terminal/runtime/runtime-terminal-contracts'
import { masked, maskedFields } from './agent-request-chat'
import { waitsForPerson } from './agent-control-terminal'

/** A worker's prompt that Orca holds: `orchestration approve` and `deny` take the same ID. */
export function heldApprovalRequest(
  approval: WorkerApprovalPayload,
  status: AgentStatusIpcPayload | undefined
): AgentRequest {
  const { title, tool, detail, reason } = approval.summary
  return {
    requestId: approval.approvalId,
    revision: 1,
    openedAt: status && waitsForPerson(status) ? status.stateStartedAt : null,
    personOnly: approval.personOnly === true,
    // A hook's tool input is kept this long, with no mark where it was cut.
    ...((detail?.length ?? 0) >= AGENT_STATUS_TOOL_INPUT_MAX_LENGTH
      ? { shortened: true as const }
      : {}),
    kind: 'approval',
    title,
    input: detail,
    ...maskedFields({ tool, reason })
  }
}

/** What the agent's own report says it waits for. Orca has no way to answer it but keys typed into
 *  the terminal, which it never does, so it stays with a person. */
export function statusRequest(status: AgentStatusIpcPayload): AgentRequest | null {
  if (!waitsForPerson(status)) {
    return null
  }
  const { interactivePrompt, toolName, toolInput, stateStartedAt } = status
  const base = {
    // One wait can show several prompts in turn without its start changing.
    requestId: requestIdOf(stateStartedAt, [interactivePrompt, toolName, toolInput]),
    revision: 1,
    openedAt: stateStartedAt,
    personOnly: true
  }
  const ask = parseAskFromStatus(interactivePrompt, toolName)
  if (ask) {
    return {
      ...base,
      kind: 'question',
      questions: ask.questions.map(({ question, header, multiSelect, options }) => ({
        ...maskedFields({ header }),
        question: masked(question),
        multiSelect,
        options: options.map(({ label, description }) => ({
          label: masked(label),
          ...maskedFields({ description })
        }))
      }))
    }
  }
  const approval = parseNativeChatApprovalEnvelope(interactivePrompt, status.agentType)
  if (!approval) {
    return { ...base, kind: 'unknown' }
  }
  const input = approval.summary ?? null
  return {
    ...base,
    ...(input?.endsWith('…') ? { shortened: true as const } : {}),
    kind: 'approval',
    title: `Allow ${masked(approval.tool)}?`,
    tool: masked(approval.tool),
    input: input === null ? null : masked(input)
  }
}

/** A dialog Orca sees only on the screen. */
export function unnamedRequest({ reason, since }: RuntimeTerminalInteractiveWait): AgentRequest {
  return {
    requestId: requestIdOf(since ?? 0, [reason]),
    revision: 1,
    openedAt: since ?? null,
    personOnly: true,
    kind: 'unknown',
    ...(reason ? { text: reason } : {})
  }
}

function requestIdOf(since: number, words: readonly (string | undefined)[]): string {
  return `terminal:${since}:${threadPromptDigest(JSON.stringify(words)).slice(0, 12)}`
}
