import type {
  AgentChangesResult,
  AgentListResult,
  AgentReadResult,
  AgentSendResult,
  AgentShowResult,
  AgentWaitResult
} from '../../agent-conversations/agent-conversation-contracts'
import type { AgentLaunchResult } from '../../agent-launch/contracts/agent-launch-intent'

export type AgentRpcResults = {
  'agent.changes': AgentChangesResult
  'agent.launch': AgentLaunchResult
  'agent.launchReplay': AgentLaunchResult
  'agent.list': AgentListResult
  'agent.read': AgentReadResult
  'agent.send': AgentSendResult
  'agent.show': AgentShowResult
  'agent.wait': AgentWaitResult
}
