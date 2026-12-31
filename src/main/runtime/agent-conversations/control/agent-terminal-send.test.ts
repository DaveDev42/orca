import { beforeEach, expect, it, vi } from 'vitest'
import type { RpcContext } from '../../rpc/core'
import type { ResolvedAgentConversation } from '../agent-conversation-address'
import { typeIntoTerminalAgent } from './agent-terminal-send'

const pane = vi.hoisted(() => ({ state: 'done' }))
const ID = '3540ecf3-47c3-4876-b825-81bf5d6b3595'

vi.mock('../../../agent-hooks/server/agent-hook-server', () => ({
  agentHookServer: {
    terminalAgentPlaces: async () => [{ paneKey: 'tab:leaf' }],
    getPublicStatusSnapshotForPane: () => [{ orcaSessionId: ID, state: pane.state }]
  }
}))

type Guards = { beforeWrite: () => void; assertContinuation: () => void }

/** Runs the guards where the terminal's prompt writer does: before the paste and before its Enter. */
function terminal(afterPaste: () => void) {
  const written: string[] = []
  const receipt = { requestId: 'r1', checkpoint: vi.fn(), record: vi.fn() }
  const parts = {
    records: {
      hasLiveTerminalForPaneKey: () => true,
      getTerminalHandleForPaneKey: () => 'term_1'
    },
    mail: { isTerminalRunningSettledPromptAgent: async () => true },
    input: {
      sendTerminalAgentPrompt: async (_handle: string, text: string, guards: Guards) => {
        guards.beforeWrite()
        guards.assertContinuation()
        written.push(text)
        afterPaste()
        guards.beforeWrite()
        written.push('Enter')
        return { handle: 'term_1', accepted: true, bytesWritten: 1 }
      }
    }
  }
  const send = () =>
    typeIntoTerminalAgent(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the send reads only these parts of its context
      { runtime: { parts } } as unknown as RpcContext,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the send reads only the ID
      { kind: 'terminal', orcaSessionId: ID } as Extract<
        ResolvedAgentConversation,
        { kind: 'terminal' }
      >,
      'yes',
      receipt
    )
  return { written, receipt, send }
}

beforeEach(() => {
  pane.state = 'done'
})

it.each(['waiting', 'blocked'])('types nothing while the agent is %s', async (state) => {
  pane.state = state
  const { written, receipt, send } = terminal(() => {})
  await expect(send()).rejects.toMatchObject({ code: 'agent_prompt_blocked' })
  expect(written).toEqual([])
  expect(receipt.checkpoint).not.toHaveBeenCalled()
})

it('presses no Enter when a prompt opens after the paste, and says the text is left behind', async () => {
  const { written, receipt, send } = terminal(() => {
    pane.state = 'waiting'
  })
  await expect(send()).rejects.toThrow('may be left in the input of term_1')
  expect(written).toEqual(['yes'])
  expect(receipt.checkpoint).toHaveBeenCalledOnce()
  expect(receipt.record).not.toHaveBeenCalled()
})
