import type {
  AgentChangesResult,
  AgentListResult,
  AgentReadResult,
  AgentSendResult,
  AgentShowResult,
  AgentWaitResult
} from '../../agent-conversations/agent-conversation-contracts'
import type {
  AgentEventsResult,
  AgentOwnersResult
} from '../../agent-conversations/events/agent-event-contracts'
import type {
  AgentCloseResult,
  AgentRequestsResult,
  AgentStopResult
} from '../../agent-conversations/agent-control-contracts'
import type { AgentLaunchResult } from '../../agent-launch/contracts/agent-launch-intent'

export type AgentRpcResults = {
  'agent.changes': AgentChangesResult
  'agent.close': AgentCloseResult
  'agent.events': AgentEventsResult
  'agent.launch': AgentLaunchResult
  'agent.launchReplay': AgentLaunchResult
  'agent.list': AgentListResult
  'agent.owners': AgentOwnersResult
  'agent.read': AgentReadResult
  'agent.requests': AgentRequestsResult
  'agent.send': AgentSendResult
  'agent.show': AgentShowResult
  'agent.stop': AgentStopResult
  'agent.wait': AgentWaitResult
}
