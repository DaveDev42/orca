import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentConversationRow } from '#shared/agent-conversations/agent-conversation-contracts'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  AGENT_WATCH_HANDLERS,
  resolveAgentWatchHosts,
  untilParentExits,
  watchAgentHosts
} from './agent-watch'
import type { AgentWatchHost } from './agent-watch-host'

const agent = (over: Partial<AgentConversationRow> = {}): AgentConversationRow => ({
  orcaSessionId: 's1',
  kind: 'chat',
  agent: 'claude',
  state: 'working',
  worktreeId: 'w1',
  workspace: 'main',
  paneKey: 'p1',
  title: 'Fix it',
  lastAssistantMessage: 'private reply',
  updatedAt: 1,
  ...over
})

/** A host whose status can be changed, dropped and restarted between waits. */
function fakeHost(name: string, agents: AgentConversationRow[]) {
  let epoch = 0
  let revision = 0
  let failure: Error | null = null
  let truncated = false
  const waiting = new Set<() => void>()
  const wake = (): void => waiting.forEach((resume) => resume())
  const call = vi.fn(
    async (method: string, params: { cursor?: string }, options: { signal: AbortSignal }) => {
      if (failure) {
        throw failure
      }
      if (method === 'agent.list') {
        return { result: { agents: [...agents], truncated } }
      }
      if (params.cursor === `${epoch}:${revision}`) {
        await new Promise<void>((resolve) => {
          waiting.add(resolve)
          options.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        waiting.clear()
        if (failure) {
          throw failure
        }
      }
      const cursor = `${epoch}:${revision}`
      return { result: { cursor, changed: params.cursor !== cursor } }
    }
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the watcher uses only call, with the replies above.
  const connect = vi.fn(() => ({ call }) as never)
  return {
    host: { id: name, name, connect } satisfies AgentWatchHost,
    call,
    connect,
    set: (next: AgentConversationRow[], cut = false) => {
      agents = next
      truncated = cut
      revision += 1
      wake()
    },
    fail: (error: Error) => {
      failure = error
      wake()
    },
    recover: () => {
      failure = null
    },
    restart: (next: AgentConversationRow[]) => {
      agents = next
      failure = null
      epoch += 1
      revision = 0
    }
  }
}

function watch(hosts: AgentWatchHost[]) {
  const events: Record<string, unknown>[] = []
  let open = true
  const done = watchAgentHosts(hosts, async (line) => {
    expect(line.endsWith('\n')).toBe(true)
    if (open) {
      events.push(JSON.parse(line))
    }
    return open
  })
  return { events, done, close: () => (open = false) }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('prints a snapshot, then each change with its host, without the last reply', async () => {
  const fake = fakeHost('Build server', [agent()])
  const { events, done, close } = watch([fake.host])
  await vi.advanceTimersByTimeAsync(0)
  expect(events).toMatchObject([
    { type: 'host', status: 'connected', host: { id: 'Build server', name: 'Build server' } },
    { type: 'snapshot', truncated: false, agents: [{ paneKey: 'p1', state: 'working' }] }
  ])
  expect(JSON.stringify(events)).not.toContain('private reply')

  events.length = 0
  fake.set([agent({ state: 'waiting' }), agent({ paneKey: 'p2', kind: 'terminal' })])
  await vi.advanceTimersByTimeAsync(300)
  expect(events).toMatchObject([
    { change: 'updated', previousState: 'working', agent: { paneKey: 'p1', state: 'waiting' } },
    { change: 'added', agent: { paneKey: 'p2', kind: 'terminal' } }
  ])

  events.length = 0
  // Heartbeats of a working agent are not news; a cut-off listing never reports a close.
  fake.set([agent({ paneKey: 'p2', kind: 'terminal', updatedAt: 7 })], true)
  await vi.advanceTimersByTimeAsync(300)
  expect(events).toEqual([])
  fake.set([])
  await vi.advanceTimersByTimeAsync(300)
  expect(events.map((event) => event.change)).toEqual(['removed', 'removed'])

  close()
  fake.set([agent()])
  await vi.advanceTimersByTimeAsync(300)
  await done
})

it('prints what changed while a host was away, and leaves other hosts alone', async () => {
  const away = fakeHost('laptop', [agent({ state: 'working' })])
  const steady = fakeHost('server', [])
  const { events, done, close } = watch([away.host, steady.host])
  await vi.advanceTimersByTimeAsync(0)
  events.length = 0

  away.fail(new RuntimeClientError('remote_runtime_unavailable', 'gone'))
  await vi.advanceTimersByTimeAsync(20_000)
  steady.set([agent({ paneKey: 'p9', state: 'blocked' })])
  await vi.advanceTimersByTimeAsync(300)
  expect(events).toMatchObject([
    { type: 'host', status: 'disconnected', reason: 'remote_runtime_unavailable' },
    { type: 'change', change: 'added', host: { name: 'server' } }
  ])

  events.length = 0
  away.restart([agent({ state: 'done' })])
  await vi.advanceTimersByTimeAsync(60_300)
  expect(events).toMatchObject([
    { type: 'host', status: 'connected', host: { name: 'laptop' } },
    { change: 'updated', previousState: 'working', agent: { state: 'done' } }
  ])
  close()
  steady.set([])
  await vi.advanceTimersByTimeAsync(300)
  // One closed pipe ends every host's loop.
  await done
})

it('says a host is back at once even when nothing changed on it', async () => {
  const fake = fakeHost('laptop', [agent()])
  const { events, done, close } = watch([fake.host])
  await vi.advanceTimersByTimeAsync(0)
  fake.fail(new RuntimeClientError('remote_runtime_unavailable', 'gone'))
  await vi.advanceTimersByTimeAsync(100)
  events.length = 0
  fake.recover()
  await vi.advanceTimersByTimeAsync(2_400)
  expect(events).toMatchObject([{ type: 'host', status: 'connected' }])
  // A new client, so an address that changed meanwhile is read again.
  expect(fake.connect).toHaveBeenCalledTimes(2)
  close()
  fake.set([])
  await vi.advanceTimersByTimeAsync(300)
  await done
})

it('says when a host is too old, and asks it again rarely', async () => {
  const old = fakeHost('old', [])
  old.fail(new RuntimeClientError('method_not_found', 'Unknown method'))
  const { events, done, close } = watch([old.host])
  await vi.advanceTimersByTimeAsync(9 * 60_000)
  expect(events).toMatchObject([{ type: 'host', status: 'unsupported' }])
  expect(old.call).toHaveBeenCalledTimes(1)
  close()
  old.restart([])
  await vi.advanceTimersByTimeAsync(61_000)
  await done
})

it('ends a quiet watch when the launcher that started it is gone', async () => {
  const fake = fakeHost('server', [])
  let alive = true
  const done = watchAgentHosts(
    [fake.host],
    async () => true,
    untilParentExits(42, (pid) => pid === 42 && alive)
  )
  await vi.advanceTimersByTimeAsync(20_000)
  alive = false
  await vi.advanceTimersByTimeAsync(5_000)
  await done
  expect(vi.getTimerCount()).toBe(0)
})

it('resolves --hosts by name or ID, once each, and refuses unknown or shared names', () => {
  const environments = [
    { id: 'e1', name: 'Build server' },
    { id: 'e2', name: 'twin' },
    { id: 'e3', name: 'twin' }
  ]
  const resolve = (names: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the chosen ids are checked.
    resolveAgentWatchHosts(names, environments, () => ({}) as never).map(({ id }) => id)
  expect(resolve('local, build SERVER,e1,,e3')).toEqual([null, 'e1', 'e3'])
  expect(() => resolve('nope')).toThrow('No saved server is named "nope"')
  expect(() => resolve('twin')).toThrow('e2, e3')
  expect(() => resolve(' , ')).toThrow('at least one host')
})

it('refuses plain output and two ways of naming hosts', async () => {
  const run = (json: boolean, flags: [string, string][]) =>
    AGENT_WATCH_HANDLERS['agent watch']!({
      flags: new Map(flags),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: both refusals come before any call.
      client: {} as never,
      cwd: '/',
      json
    })
  await expect(run(false, [])).rejects.toThrow('needs --json')
  await expect(
    run(true, [
      ['hosts', 'local'],
      ['environment', 'x']
    ])
  ).rejects.toThrow('not both')
})
