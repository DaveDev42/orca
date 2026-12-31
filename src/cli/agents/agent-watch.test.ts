import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentConversationRow } from '#shared/agent-conversations/agent-conversation-contracts'
import type { AgentEvent } from '#shared/agent-conversations/events/agent-event-contracts'
import { decodeAgentEventCursor } from '#shared/agent-conversations/events/agent-event-cursor'
import type { AgentEventFilter } from '#shared/agent-conversations/events/agent-event-filter'
import { RuntimeClientError } from '../runtime/connection/types'
import type { AgentEventHost } from './agent-event-hosts'
import type { AgentEventRequest } from './agent-event-request'
import { readPastAgentEvents } from './agent-events'
import { untilParentExits, watchAgentHosts, type AgentWatchRun } from './agent-watch'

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

type Asked = {
  after?: { record: string; seq: number }
  since?: number
  before?: number
  limit: number
  waitMs?: number
  cursor?: string
}

/** A host with a record, or an old one that can only be compared. */
function fakeHost(name: string, { old = false } = {}) {
  let agents = [agent()]
  let record = 'r1'
  let kept = 0
  let revision = 0
  let failure: Error | null = null
  let allowed = true
  const events: AgentEvent[] = []
  const waiting = new Set<() => void>()
  const wake = (): void => waiting.forEach((resume) => resume())
  const untilWoken = (signal?: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      waiting.add(resolve)
      signal?.addEventListener('abort', () => resolve(), { once: true })
    })
  const read = ({ after, since = 0, before = Infinity, limit }: Asked) => {
    const position = { record, seq: events.length }
    if (after && (after.record !== record || after.seq < kept)) {
      const lost = after.record === record ? 'expired' : 'replaced'
      return { position, events: [], more: false, lost }
    }
    const found = events.filter(
      ({ seq, at }) => seq > Math.max(after?.seq ?? 0, kept) && at >= since && seq < before
    )
    const newest = !after && !since
    const page = newest ? found.slice(Math.max(0, found.length - limit)) : found.slice(0, limit)
    const more = found.length > page.length
    return {
      position: more && !newest ? { record, seq: page.at(-1)!.seq } : position,
      events: page,
      more
    }
  }
  const call = vi.fn(async (method: string, asked: Asked, options?: { signal?: AbortSignal }) => {
    if (failure) {
      throw failure
    }
    if (method === 'agent.list') {
      return { result: { agents: [...agents], truncated: false } }
    }
    if (method === 'agent.events') {
      if (old) {
        throw new RuntimeClientError('method_not_found', 'Unknown method')
      }
      if (asked.waitMs && read(asked).events.length === 0 && !('lost' in read(asked))) {
        await untilWoken(options?.signal)
      }
    } else if (asked.cursor === String(revision)) {
      await untilWoken(options?.signal)
    }
    if (failure) {
      throw failure
    }
    return method === 'agent.events'
      ? { result: read(asked) }
      : { result: { cursor: String(revision), changed: asked.cursor !== String(revision) } }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader uses only call, with the replies above.
  const connect = vi.fn(() => ({ call }) as never)
  const host: AgentEventHost = {
    environmentId: name,
    id: `runtime:${name}`,
    name,
    connect,
    allowed: async () => allowed
  }
  return {
    host,
    call,
    connect,
    add: (over: Partial<AgentConversationRow> = {}, event: Partial<AgentEvent> = {}) => {
      const { lastAssistantMessage: _private, ...row } = agent(over)
      events.push({
        seq: events.length + 1,
        at: events.length + 1,
        kind: 'status',
        previousState: 'working',
        entered: true,
        agent: row,
        ...event
      })
      wake()
    },
    set: (next: AgentConversationRow[]) => {
      agents = next
      revision += 1
      wake()
    },
    fail: (error: Error | null) => {
      failure = error
      wake()
    },
    expire: (through: number) => {
      kept = through
    },
    replace: () => {
      record = 'r2'
      wake()
    },
    turnOff: () => {
      allowed = false
      wake()
    }
  }
}

type Line = Record<string, unknown> & { cursor: string }

function request(
  hosts: AgentEventHost[],
  filter: AgentEventFilter = {},
  cursor?: string
): AgentEventRequest {
  return {
    hosts,
    filter,
    owners: async (agents) => [...agents],
    positions: (cursor && decodeAgentEventCursor(cursor)) || {}
  }
}

function watch(asked: AgentEventRequest, run: Partial<AgentWatchRun> = {}) {
  const lines: Line[] = []
  const stop = new AbortController()
  let open = true
  const done = watchAgentHosts(asked, {
    write: async (line) => {
      if (open) {
        lines.push(JSON.parse(JSON.stringify(line)))
      }
      return open
    },
    stopped: stop.signal,
    ...run
  })
  const take = (): Line[] => lines.splice(0)
  return { lines, take, done, stop: () => stop.abort(), close: () => (open = false) }
}

const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('opens with a snapshot, then prints each change, and never a reply', async () => {
  const fake = fakeHost('server')
  const { take, lines, done, stop } = watch(request([fake.host]))
  await settle()
  fake.add({ state: 'waiting' })
  await settle()
  expect(lines).toMatchObject([
    { type: 'host', status: 'connected', host: { id: 'runtime:server', name: 'server' } },
    { type: 'snapshot', agents: [{ paneKey: 'p1' }] },
    {
      type: 'change',
      change: 'status',
      seq: 1,
      previousState: 'working',
      agent: { state: 'waiting' }
    }
  ])
  expect(JSON.stringify(take())).not.toContain('private reply')
  stop()
  expect(await done).toBe(0)
  expect(take()).toMatchObject([{ type: 'end', reason: 'stopped' }])
  expect(vi.getTimerCount()).toBe(0)
})

it('continues from any line it printed without missing a change, past ones it filtered out', async () => {
  const fake = fakeHost('server')
  const first = watch(request([fake.host], { states: ['waiting'] }))
  await settle()
  fake.add({ state: 'waiting' })
  fake.add({ state: 'done' })
  await settle()
  const { cursor } = first.take().at(-1)!
  first.stop()
  await first.done
  fake.add({ state: 'waiting' })
  fake.add({ state: 'blocked' })

  const past = await readPastAgentEvents(request([fake.host], {}, cursor), { limit: 2 })
  expect(past.lines).toMatchObject([{ seq: 2 }, { seq: 3 }, { type: 'end', reason: 'limit' }])
  const second = watch(request([fake.host], {}, past.lines.at(-1)!.cursor), { timeoutMs: 1_000 })
  await settle()
  expect(second.take()).toMatchObject([{ status: 'connected' }, { seq: 4 }])
  await settle(1_000)
  expect(await second.done).toBe(0)
  expect(second.take()).toMatchObject([{ type: 'end', reason: 'timeout' }])
})

it('says what is lost, then what is open now', async () => {
  const fake = fakeHost('server')
  fake.add()
  fake.add()
  fake.add()
  const { cursor } = (await readPastAgentEvents(request([fake.host]), { limit: 3 })).lines[0]!
  fake.expire(2)
  const expired = await readPastAgentEvents(request([fake.host], {}, cursor), { limit: 5 })
  expect(expired.lines).toMatchObject([
    { type: 'events_lost', reason: 'expired' },
    { type: 'snapshot' },
    { type: 'end', reason: 'complete' }
  ])
  const { take, done, stop } = watch(request([fake.host], {}, expired.lines.at(-1)!.cursor))
  await settle()
  expect(take()).toMatchObject([{ status: 'connected' }])
  fake.replace()
  await settle()
  expect(take()).toMatchObject([{ type: 'events_lost', reason: 'replaced' }, { type: 'snapshot' }])
  stop()
  await done
})

it('prints one line per drop and catches up, without holding other hosts back', async () => {
  const away = fakeHost('laptop')
  const steady = fakeHost('server')
  const { take, done, close } = watch(request([away.host, steady.host]))
  await settle()
  take()
  away.fail(new RuntimeClientError('remote_runtime_unavailable', 'gone'))
  await settle(20_000)
  steady.add()
  await settle()
  expect(take()).toMatchObject([
    { type: 'host', status: 'disconnected', reason: 'remote_runtime_unavailable' },
    { type: 'change', host: { name: 'server' } }
  ])
  away.add({ state: 'done' })
  away.fail(null)
  await settle(60_000)
  expect(take()).toMatchObject([
    { type: 'host', status: 'connected', host: { name: 'laptop' } },
    { type: 'change', agent: { state: 'done' } }
  ])
  // A new client, so an address that changed meanwhile is read again.
  expect(away.connect.mock.calls.length).toBeGreaterThan(1)
  close()
  steady.add()
  await settle()
  // One closed pipe ends every host's loop.
  expect(await done).toBe(0)
})

it('compares an old host, and says it cannot be continued', async () => {
  const fake = fakeHost('old', { old: true })
  const { take, done, stop } = watch(request([fake.host], { owners: ['helper'] }))
  await settle()
  expect(take()).toMatchObject([
    { status: 'connected', resumable: false, ownersKnown: false },
    { type: 'snapshot' }
  ])
  stop()
  await done

  const plain = watch(request([fake.host]))
  await settle()
  plain.take()
  fake.set([agent({ state: 'waiting' }), agent({ paneKey: 'p2', hostId: 'ssh:other' })])
  await settle(300)
  // The agent it reaches over SSH is not its own to report.
  expect(plain.take()).toMatchObject([
    { change: 'status', previousState: 'working', agent: { paneKey: 'p1', state: 'waiting' } }
  ])
  fake.set([])
  await settle(300)
  expect(plain.take()).toMatchObject([{ change: 'closed' }])
  plain.stop()
  await plain.done
  expect((await readPastAgentEvents(request([fake.host]), { limit: 1 })).failed).toBe(true)
})

it('leaves a server alone once a person turns it off', async () => {
  const fake = fakeHost('server')
  const { take, done } = watch(request([fake.host]))
  await settle()
  take()
  fake.turnOff()
  fake.add()
  await settle()
  expect(await done).toBe(0)
  const { length } = fake.call.mock.calls
  await settle(600_000)
  expect(fake.call.mock.calls).toHaveLength(length)
  expect(take().at(-2)).toMatchObject({ status: 'disconnected', reason: 'session_events_off' })
})

it('reads the newest events through pages of ones that do not match', async () => {
  const fake = fakeHost('server')
  fake.add({ state: 'waiting' })
  fake.add({ state: 'waiting' })
  for (let index = 0; index < 1_200; index += 1) {
    fake.add({ state: 'done' })
  }
  const past = await readPastAgentEvents(request([fake.host], { states: ['waiting'] }), {
    limit: 1
  })
  expect(past.lines).toMatchObject([{ seq: 2 }, { type: 'end', reason: 'complete' }])
  fake.add({ state: 'waiting' })
  const next = await readPastAgentEvents(request([fake.host], {}, past.lines.at(-1)!.cursor), {
    limit: 9
  })
  expect(next.lines.map((line) => 'seq' in line && line.seq)).toEqual([1_203, false])
})

it('ends a quiet watch when the launcher that started it is gone', async () => {
  const fake = fakeHost('server')
  let alive = true
  const { done } = watch(request([fake.host]), {
    untilOrphaned: untilParentExits(42, (pid) => pid === 42 && alive)
  })
  await settle(20_000)
  alive = false
  await settle(5_000)
  await done
  expect(vi.getTimerCount()).toBe(0)
})
