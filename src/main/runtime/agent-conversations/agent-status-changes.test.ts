import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { classifyRuntimeLongPoll } from '../rpc/server/runtime-rpc-long-poll'
import { waitForAgentStatusChange, type AgentStatusChangesRuntime } from './agent-status-changes'

const TERMINAL = 'tab-1:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CHAT = 'structured-agent-session:chat-1'

function host() {
  const rows = new Map<string, Partial<AgentStatusIpcPayload>>()
  const listeners = new Set<(paneKey: string) => void>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tracker reads only these two members and the fields set below.
  const runtime = {
    parts: {
      host: {
        subscribeAgentStatusRowChanges: (listener: (paneKey: string) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
      },
      agents: {
        readAgentStatusOfPanes: (panes: readonly string[]) =>
          panes.flatMap((pane) => (rows.has(pane) ? [{ ...rows.get(pane), paneKey: pane }] : []))
      }
    }
  } as unknown as AgentStatusChangesRuntime
  const commit = (pane: string, row: Partial<AgentStatusIpcPayload> | null): void => {
    if (row) {
      rows.set(pane, row)
    } else {
      rows.delete(pane)
    }
    listeners.forEach((listener) => listener(pane))
  }
  return { runtime, commit, listeners }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

async function settledWithin(wait: Promise<unknown>, ms: number): Promise<boolean> {
  let settled = false
  void wait.then(() => (settled = true))
  await vi.advanceTimersByTimeAsync(ms)
  return settled
}

it('answers at once without a current cursor, then holds until the deadline', async () => {
  const { runtime } = host()
  const first = await waitForAgentStatusChange(runtime, {})
  expect(first.changed).toBe(true)
  expect((await waitForAgentStatusChange(runtime, { cursor: 'before-restart:0' })).changed).toBe(
    true
  )
  const held = waitForAgentStatusChange(runtime, { cursor: first.cursor, timeoutMs: 1_000 })
  expect(await settledWithin(held, 999)).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(await held).toEqual({ cursor: first.cursor, changed: false })
})

it.each([
  ['a terminal agent', TERMINAL],
  ['a chat', CHAT]
])('wakes on the status of %s, not on work inside one state', async (_name, pane) => {
  const { runtime, commit } = host()
  await waitForAgentStatusChange(runtime, {})
  commit(pane, { state: 'working', stateStartedAt: 1, toolName: 'Read' })
  const { cursor } = await waitForAgentStatusChange(runtime, {})
  const held = waitForAgentStatusChange(runtime, { cursor })
  commit(pane, { state: 'working', stateStartedAt: 1, toolName: 'Bash', receivedAt: 9 })
  expect(await settledWithin(held, 10)).toBe(false)
  commit(pane, { state: 'waiting', stateStartedAt: 2 })
  const woken = await held
  expect(woken.changed).toBe(true)

  // A change between two waits is not lost, and closing the pane is one too.
  commit(pane, null)
  expect((await waitForAgentStatusChange(runtime, { cursor: woken.cursor })).changed).toBe(true)
})

it('releases a caller that leaves and listens once for many', async () => {
  const { runtime, commit, listeners } = host()
  const { cursor } = await waitForAgentStatusChange(runtime, {})
  const controller = new AbortController()
  const leaving = waitForAgentStatusChange(runtime, { cursor }, controller.signal)
  const staying = waitForAgentStatusChange(runtime, { cursor })
  controller.abort()
  expect(await leaving).toEqual({ cursor, changed: false })
  commit(CHAT, { state: 'done', stateStartedAt: 3 })
  expect((await staying).changed).toBe(true)
  expect(listeners.size).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('is held as a long poll, so idle sockets get keepalives', () => {
  expect(classifyRuntimeLongPoll({ id: '1', authToken: 't', method: 'agent.changes' })).toBe('wait')
})
