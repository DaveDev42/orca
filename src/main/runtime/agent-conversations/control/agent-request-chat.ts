import type {
  AgentRequest,
  AgentRequestOption,
  AgentRequestQuestion
} from '#shared/agent-conversations/agent-control-contracts'
import type {
  AgentJournalApprovalItem,
  AgentJournalPromptOption,
  AgentJournalQuestionItem,
  AgentJournalRenderItem
} from '#shared/agent-session/journal/agent-session-journal-types'
import { MAX_TOOL_DETAIL_LENGTH } from '#shared/native-chat/tools/native-chat-tool-summary'
import { replaceWrappedDispatchCapabilities } from '../../orchestration/terminal-authority/views/worker-terminal-redaction'
import { chatApprovalRedactedAcrossLines } from '../../orchestration/workers/approvals/worker-approval'

/** A worker's Dispatch capability can appear in what it asks to run; it must not leave the chat. */
export const masked = (text: string): string => replaceWrappedDispatchCapabilities(text).value

export function maskedFields<Name extends string>(
  fields: Record<Name, string | null | undefined>
): Partial<Record<Name, string>> {
  const known: Partial<Record<Name, string>> = {}
  for (const name in fields) {
    const text = fields[name]
    if (text) {
      known[name] = masked(text)
    }
  }
  return known
}

/** A chat's open prompt under its journal item and revision, which its own answers check. */
export function chatRequest(item: AgentJournalRenderItem): AgentRequest {
  const { itemId: requestId, revision, observedAt: openedAt, body } = item
  const base = { requestId, revision, openedAt }
  const cut = item.shortened ? { shortened: true as const } : {}
  if (body.kind === 'question') {
    return {
      ...base,
      personOnly: false,
      ...cut,
      kind: 'question',
      questions: questionsOf(body)
    }
  }
  if (body.kind !== 'approval') {
    return { ...base, personOnly: true, ...cut, kind: 'unknown' }
  }
  return {
    ...base,
    personOnly:
      body.personOnly === true || isUnknownSubject(body) || chatApprovalRedactedAcrossLines(body),
    // The chat keeps this much of a tool's input and an ellipsis for the rest.
    ...((body.detail?.length ?? 0) > MAX_TOOL_DETAIL_LENGTH ? { shortened: true as const } : cut),
    kind: 'approval',
    ...approvalText(body),
    options: body.options.map(optionOf)
  }
}

/** A newer Orca wrote what this one can't show, so no agent may be told it saw all of it. */
function isUnknownSubject({ subject }: AgentJournalApprovalItem): boolean {
  return subject !== undefined && subject.kind !== 'plan' && subject.kind !== 'url'
}

function approvalText(body: AgentJournalApprovalItem) {
  const { decisionReason, withoutCommand, subject } = body
  const detail = body.detail ?? (subject && 'url' in subject ? subject.url : null)
  return {
    title: masked(body.title),
    input: withoutCommand || detail === null ? null : masked(detail),
    ...maskedFields({
      tool: body.toolName ?? body.displayName,
      description: body.description,
      reason: decisionReason ?? (withoutCommand ? detail : null),
      blockedPath: body.blockedPath
    })
  }
}

function questionsOf(body: AgentJournalQuestionItem): AgentRequestQuestion[] {
  const { question, options, freeTextQuestionId } = body
  const asked = body.questions ?? [
    { id: undefined, header: undefined, question, options, multiSelect: false, freeTextQuestionId }
  ]
  return asked.map((entry) => ({
    ...(entry.id !== undefined ? { id: entry.id } : {}),
    ...maskedFields({ header: entry.header }),
    question: masked(entry.question),
    multiSelect: entry.multiSelect,
    options: entry.options.map(optionOf),
    freeText: entry.freeTextQuestionId !== undefined,
    ...('skippable' in entry && entry.skippable ? { skippable: true as const } : {})
  }))
}

function optionOf({ id, label, description }: AgentJournalPromptOption): AgentRequestOption {
  return { id, label: masked(label), ...maskedFields({ description }) }
}
