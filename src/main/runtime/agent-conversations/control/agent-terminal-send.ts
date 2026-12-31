import {
  AGENT_CONVERSATION_REFUSAL_CODES as CODES,
  type AgentSendResult
} from '#shared/agent-conversations/agent-conversation-contracts'
import type { AgentTerminalSendCheckpoint } from '#shared/agent-conversations/agent-send-receipt-schema'
import { isBareStructuredAgentSessionClearCommand } from '#shared/agent-session/view/structured-agent-session-composer'
import type { RuntimeTerminalSend } from '#shared/terminal/runtime/runtime-terminal-send-contract'
import { isComposerOccupiedRefusal } from '../../terminal/input/occupied-agent-composer'
import type { RpcContext } from '../../rpc/core'
import { assertTerminalSendTextWithinLimit } from '../../rpc/methods/terminal/terminal-input-delivery'
import type { ResolvedAgentConversation } from '../agent-conversation-address'
import { AgentConversationRefusal } from '../agent-conversation-refusal'
import {
  runningTerminalPlace,
  terminalAgentStatus,
  waitsForPerson,
  type TerminalAgentPlace
} from './agent-control-terminal'

const NOTHING_SENT = 'Nothing was sent.'

/** `orca agent send` to a terminal agent: typed and submitted as `terminal send --text --enter` does,
 *  but never into a sleeping agent, a shell, an open prompt or a person's draft. */
export async function typeIntoTerminalAgent(
  ctx: RpcContext,
  { orcaSessionId }: Extract<ResolvedAgentConversation, { kind: 'terminal' }>,
  text: string,
  receipt: {
    requestId: string
    checkpoint: (checkpoint: AgentTerminalSendCheckpoint) => void
    record: (result: AgentSendResult) => void
  }
): Promise<AgentSendResult> {
  const { runtime } = ctx
  await assertTerminalSendTextWithinLimit(text)
  if (isBareStructuredAgentSessionClearCommand(text)) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `\`orca agent send\` can't run /clear: it would end the conversation this ID names. ${NOTHING_SENT}`
    )
  }
  const place = await runningTerminalPlace(runtime, orcaSessionId, NOTHING_SENT)
  if (!place) {
    throw new AgentConversationRefusal(
      CODES.notRunning,
      `Agent ${orcaSessionId} is asleep or has exited, so there is no input to type into. Open its workspace in Orca to wake it, then send again. ${NOTHING_SENT}`
    )
  }
  let typed = false
  const assertNoPrompt = (): void => {
    // The writer drops reports older than 30 minutes; a prompt can stay open longer than that.
    if (waitsForPerson(terminalAgentStatus(orcaSessionId, place))) {
      throw promptOpen(orcaSessionId, place, typed)
    }
  }
  assertNoPrompt()
  let sent: RuntimeTerminalSend
  try {
    sent = await runtime.parts.input.sendTerminalAgentPrompt(place.handle, text, {
      // Orca's own paste must not read as a person typing between it and its Enter.
      inputKind: 'orchestration',
      inputSource: 'programmatic',
      refuseComposerDraft: 'person-typed',
      withholdSubmitOnDialog: true,
      acceptQueued: true,
      observationTimeoutMs: 0,
      requestId: receipt.requestId,
      ...(ctx.signal ? { observationSignal: ctx.signal } : {}),
      // Runs before the paste and again before its Enter.
      beforeWrite: assertNoPrompt,
      // Runs in the same tick as the paste.
      assertContinuation: () => {
        assertNoPrompt()
        if (!typed) {
          receipt.checkpoint({ v: 1, kind: 'terminal', orcaSessionId })
          ctx.markMutationEffectPossible?.()
          typed = true
        }
      }
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'agent_prompt_blocked') {
      throw promptOpen(orcaSessionId, place, typed)
    }
    if (isComposerOccupiedRefusal(error)) {
      throw new AgentConversationRefusal(
        CODES.unavailable,
        `A person is typing in agent ${orcaSessionId}'s terminal. Try again in a moment. ${NOTHING_SENT}`
      )
    }
    throw error
  }
  if (sent.prompt?.submit && 'withheldFor' in sent.prompt.submit) {
    throw sent.prompt.submit.withheldFor === 'terminal-input'
      ? new AgentConversationRefusal(
          CODES.unavailable,
          `Someone else typed into agent ${orcaSessionId}'s terminal at the same time, so Orca did not press Enter: ${leftBehind(place)}`
        )
      : promptOpen(orcaSessionId, place, true)
  }
  const result: AgentSendResult = {
    status: 'accepted',
    receipt: {
      v: 1,
      kind: 'terminal',
      orcaSessionId,
      requestId: receipt.requestId,
      delivery: 'typed'
    }
  }
  receipt.record(result)
  return result
}

function promptOpen(
  orcaSessionId: string,
  place: TerminalAgentPlace,
  typed: boolean
): AgentConversationRefusal {
  return new AgentConversationRefusal(
    CODES.promptOpen,
    `Agent ${orcaSessionId} has a question or permission prompt open, which a message would answer. See it with \`orca agent requests ${orcaSessionId}\`. ${
      typed
        ? `It opened while the message was being typed, so Orca did not press Enter: ${leftBehind(place)}`
        : NOTHING_SENT
    }`
  )
}

function leftBehind({ handle }: TerminalAgentPlace): string {
  return `the text may be left in the input of ${handle}, not sent. Look before sending it again.`
}
