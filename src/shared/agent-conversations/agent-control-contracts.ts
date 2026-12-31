import type { AgentStatusState } from '../agent-status/contracts/agent-status-types'
import type { AgentConversationKind } from './agent-conversation-contracts'

export type AgentRequestOption = {
  /** Names the option in an answer; absent where no answer can reach the prompt from here. */
  id?: string
  label: string
  description?: string
}

export type AgentRequestQuestion = {
  id?: string
  header?: string
  question: string
  /** Several options may be chosen. */
  multiSelect: boolean
  options: AgentRequestOption[]
  /** Accepts an answer in the person's own words; absent when the host can't tell. */
  freeText?: boolean
  /** The others may be answered without this one. */
  skippable?: true
}

/** One prompt an agent waits on. `requestId` with `revision` names exactly this wording of it: an
 *  answer that carries both can't land on another prompt or on a changed one. */
export type AgentRequest = {
  requestId: string
  revision: number
  openedAt: number | null
  /** No agent may answer it, whatever its owner allowed. */
  personOnly: boolean
  /** Some text below was cut; the whole of it is only in Orca. */
  shortened?: true
} & (
  | { kind: 'question'; questions: AgentRequestQuestion[] }
  | {
      kind: 'approval'
      title: string
      tool?: string
      /** The command or input it would run; null when the agent did not say. */
      input: string | null
      description?: string
      /** Why the agent asks. */
      reason?: string
      blockedPath?: string
      options?: AgentRequestOption[]
    }
  /** Orca knows the agent waits for a person, not for what. */
  | { kind: 'unknown'; text?: string }
)

export type AgentRequestsResult = {
  orcaSessionId: string
  kind: AgentConversationKind
  /** Null when the agent isn't open. */
  state: AgentStatusState | null
  requests: AgentRequest[]
}

export type AgentStopResult = {
  orcaSessionId: string
  kind: AgentConversationKind
  /** `interrupt_sent`: its stop key was typed; only the terminal shows what the agent did with it. */
  status: 'stopped' | 'interrupt_sent' | 'not_running'
  /** The key typed into a terminal. */
  key?: 'Esc' | 'Ctrl+C'
  /** The open prompts the stop dismissed. */
  dismissedRequests?: string[]
  /** The conversation shows who stopped it; a terminal keeps no such record. */
  noted: boolean
}

export type AgentCloseResult = {
  orcaSessionId: string
  kind: AgentConversationKind
  /** `tab_closed`: a bot's own chat, which now has no tab and whose agent keeps working. `not_running`: a terminal agent that
   *  is asleep or has exited, whose tab was left alone. */
  status: 'closed' | 'already_closed' | 'tab_closed' | 'not_running'
  noted: boolean
}
