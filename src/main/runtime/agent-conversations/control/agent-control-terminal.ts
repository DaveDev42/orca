import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'
import type { RuntimeParts } from '../../parts/runtime-part-list'
import { AgentConversationRefusal } from '../agent-conversation-refusal'

export type TerminalAgentPlace = { paneKey: string; handle: string }

type PlaceRuntime = { parts: Pick<RuntimeParts, 'records' | 'mail'> }

/** The live terminals that show this agent; one asleep has none. */
export async function liveTerminalPlaces(
  { parts: { records } }: PlaceRuntime,
  orcaSessionId: string
): Promise<TerminalAgentPlace[]> {
  const places = (await agentHookServer.terminalAgentPlaces(orcaSessionId)) ?? []
  const paneKeys = new Set(places.map((place) => place.paneKey))
  return [...paneKeys].flatMap((paneKey) => {
    const handle = records.hasLiveTerminalForPaneKey(paneKey)
      ? records.getTerminalHandleForPaneKey(paneKey)
      : null
    return handle ? [{ paneKey, handle }] : []
  })
}

/** The one terminal where this agent runs now; null when it is asleep or has exited. */
export async function runningTerminalPlace(
  runtime: PlaceRuntime,
  orcaSessionId: string,
  nothingDone: string
): Promise<TerminalAgentPlace | null> {
  const places = await liveTerminalPlaces(runtime, orcaSessionId)
  if (places.length > 1) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Agent ${orcaSessionId} is open in several terminals (${places.map(({ handle }) => handle).join(', ')}), so its ID doesn't say which one. Use \`orca terminal …\` with one of those handles. ${nothingDone}`
    )
  }
  const [place] = places
  // An agent that exited leaves its shell behind: keys and closes meant for it would reach the shell.
  return place && (await runtime.parts.mail.isTerminalRunningSettledPromptAgent(place.handle))
    ? place
    : null
}

/** What the agent's own reports last said about this conversation in this pane. */
export function terminalAgentStatus(
  orcaSessionId: string,
  { paneKey }: Pick<TerminalAgentPlace, 'paneKey'>
): AgentStatusIpcPayload | undefined {
  return agentHookServer
    .getPublicStatusSnapshotForPane(paneKey)
    .find((status) => status.orcaSessionId === orcaSessionId)
}

export function waitsForPerson(status: AgentStatusIpcPayload | undefined): boolean {
  return [status?.state, status?.mainAgent?.state].some(
    (state) => state === 'waiting' || state === 'blocked'
  )
}
