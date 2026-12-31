import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SyncDatabase from '../../../sqlite/sync-database'
import type { DeletedConversations } from './agent-event-deletions'
import {
  AgentEventRecorder,
  type AgentEventSource,
  type ObservedStatus
} from './agent-event-recorder'
import { AgentEventStore, discardAgentEventRecord } from './agent-event-store'

type Row = ObservedStatus & { kind: 'chat' | 'terminal'; id: string | null; title: string | null }

let directory: string
let path: string

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
  directory = mkdtempSync(join(tmpdir(), 'agent-events-'))
  path = join(directory, 'events.sqlite')
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

const row = (paneKey: string, over: Partial<Row> = {}): Row => ({
  paneKey,
  kind: 'terminal',
  id: `id-${paneKey}`,
  title: null,
  state: 'working',
  stateStartedAt: Date.now(),
  ...over
})

function host(rows: Row[] = []) {
  const now = new Map(rows.map((entry) => [entry.paneKey, entry]))
  const asleep = new Set<string>()
  let status: (paneKey: string) => void = () => {}
  let names: () => void = () => {}
  let deleted: (conversations: DeletedConversations) => void = () => {}
  const source: AgentEventSource<Row> = {
    statusOf: (paneKey) => now.get(paneKey) ?? null,
    statuses: () => [...now.values()],
    describer: () => (entry) => ({
      agent: {
        orcaSessionId: entry.id,
        kind: entry.kind,
        agent: 'claude',
        state: entry.state,
        worktreeId: 'w1',
        workspace: 'main',
        paneKey: entry.paneKey,
        title: entry.title,
        updatedAt: entry.stateStartedAt
      },
      ids: { chat: null, provider: entry.providerSession?.id ?? null }
    }),
    namer: () => (entry) => now.get(entry.paneKey)?.title ?? null,
    isOpenWithoutStatus: (paneKey) => asleep.has(paneKey),
    onStatusChange: (listener) => {
      status = listener
      return () => {}
    },
    onNamesChange: (listener) => {
      names = listener
      return () => {}
    },
    onDeleted: (listener) => {
      deleted = listener
      return () => {}
    }
  }
  return {
    start: () => new AgentEventRecorder(source, AgentEventStore.open(path)),
    set: (entry: Row) => {
      now.set(entry.paneKey, entry)
      status(entry.paneKey)
    },
    drop: (paneKey: string) => {
      now.delete(paneKey)
      status(paneKey)
    },
    asleep,
    renamed: () => names(),
    deleted: (conversations: Partial<DeletedConversations>) =>
      deleted({ sessionIds: [], transcriptPaths: [], ...conversations })
  }
}

const said = (recorder: AgentEventRecorder<Row>): string[] =>
  recorder
    .read({ limit: 500 })
    .events.map(
      ({ kind, previousState, agent, late }) =>
        `${kind} ${agent.paneKey} ${previousState ?? '-'}>${agent.state}${late ? ' late' : ''}`
    )

it('records what changes after it starts, not what was already open or repeats', () => {
  const machine = host([row('old', { stateStartedAt: 1 })])
  const recorder = machine.start()
  machine.set(row('a'))
  machine.set(row('a', { stateStartedAt: 5 }))
  machine.set(row('a', { state: 'waiting' }))
  vi.advanceTimersByTime(10)
  // A whole turn between two reports ends in the state it began in.
  machine.set(row('a', { state: 'waiting' }))
  machine.set(row('b', { restoredUnconfirmed: true }))
  machine.drop('old')
  vi.advanceTimersByTime(2_000)
  expect(said(recorder)).toEqual([
    'opened a ->working',
    'status a working>waiting',
    'status a waiting>waiting',
    'closed old working>working'
  ])
  recorder.dispose()
})

it('loses nothing between a read and the wait that follows it, across a restart', async () => {
  const machine = host()
  let recorder = machine.start()
  machine.set(row('a'))
  const { position } = recorder.read({ limit: 0 })
  machine.set(row('a', { state: 'done' }))
  recorder.dispose()

  recorder = machine.start()
  machine.set(row('b'))
  const next = recorder.read({ after: position, limit: 1 })
  expect(next).toMatchObject({ more: true, events: [{ seq: position.seq + 1 }] })
  const rest = recorder.read({ after: next.position, limit: 10 })
  expect(rest).toMatchObject({ more: false, events: [{ kind: 'opened', agent: { paneKey: 'b' } }] })

  const heard = recorder.untilRecorded(60_000)
  machine.set(row('b', { state: 'done' }))
  await vi.advanceTimersByTimeAsync(150)
  await heard
  expect(recorder.read({ after: rest.position, limit: 10 }).events).toHaveLength(1)
  recorder.dispose()
})

it('compares with the last run: later states are late, gone agents close, sleeping ones stay', () => {
  const before = host()
  const first = before.start()
  for (const pane of ['a', 'gone', 'slept', 'same']) {
    before.set(row(pane))
  }
  first.dispose()

  vi.advanceTimersByTime(10_000)
  const finishedAway = Date.now() - 1_000
  const after = host([
    row('a', { state: 'done', stateStartedAt: finishedAway }),
    row('same', { restoredUnconfirmed: true })
  ])
  after.asleep.add('slept')
  const second = after.start()
  vi.advanceTimersByTime(31_000)
  expect(said(second).slice(4)).toEqual([
    'status a working>done late',
    'closed gone working>working late'
  ])
  second.dispose()
})

it('tells a cursor from another record or from before the kept events', async () => {
  const machine = host()
  const recorder = machine.start()
  machine.set(row('a'))
  const { position } = recorder.read({ limit: 0 })
  expect(recorder.read({ after: { ...position, record: 'x' }, limit: 1 }).lost).toBe('replaced')
  expect(recorder.read({ after: { ...position, seq: 99 }, limit: 1 }).lost).toBe('replaced')
  recorder.dispose()

  const store = AgentEventStore.open(path)
  store.prune(Date.now() + 8 * 24 * 60 * 60_000)
  expect(store.read({ after: { ...position, seq: 0 }, limit: 1 }).lost).toBe('expired')
  // Everything expired, yet the last cursor still continues and numbers are never reused.
  expect(store.read({ after: position, limit: 1 })).toMatchObject({ events: [], position })
  store.close()

  writeFileSync(path, 'not a database at all, just text that is long enough to be read as a header')
  expect(() => AgentEventStore.open(path)).toThrow()
  await discardAgentEventRecord(path)
  const fresh = AgentEventStore.open(path)
  expect(fresh.read({ after: position, limit: 1 }).lost).toBe('replaced')
  fresh.close()
})

it('names a session once its title is known, and moves a cleared chat instead of closing it', () => {
  const machine = host()
  const recorder = machine.start()
  machine.set(row('chat-1', { kind: 'chat', id: 'root' }))
  vi.advanceTimersByTime(200)
  machine.set(row('chat-1', { kind: 'chat', id: 'root', title: 'Release notes' }))
  machine.renamed()
  vi.advanceTimersByTime(2_000)
  expect(recorder.read({ limit: 1 }).events[0]).toMatchObject({
    kind: 'named',
    before: { title: null },
    agent: { title: 'Release notes' }
  })
  machine.drop('chat-1')
  machine.set(row('chat-2', { kind: 'chat', id: 'root', state: 'done' }))
  vi.advanceTimersByTime(2_000)
  expect(said(recorder).slice(2)).toEqual(['status chat-2 working>done'])
  recorder.dispose()
})

it('closes a chat whose process is lost mid-turn, and keeps an idle one that only unloads', () => {
  const machine = host()
  const recorder = machine.start()
  machine.set(row('lost', { kind: 'chat' }))
  machine.set(row('idle', { kind: 'chat', state: 'done' }))
  machine.asleep.add('lost').add('idle')
  machine.drop('lost')
  machine.drop('idle')
  vi.advanceTimersByTime(120_000)
  expect(said(recorder)).toEqual([
    'opened lost ->working',
    'opened idle ->done',
    'closed lost working>working'
  ])
  recorder.dispose()
})

it('drops a deleted conversation, also from the file, and records nothing more of it', () => {
  const machine = host()
  const recorder = machine.start()
  const secret = 'What is the secret question'
  machine.set(row('a', { title: secret, providerSession: { key: 'session_id', id: 'provider-1' } }))
  machine.set(row('b', { title: secret, id: 'deleted-id' }))
  machine.set(row('c'))
  machine.deleted({ transcriptPaths: ['/home/me/.claude/projects/x/provider-1.jsonl'] })
  machine.deleted({ sessionIds: ['deleted-id'] })
  machine.set(row('b', { title: secret, id: 'deleted-id', state: 'done' }))
  machine.drop('b')
  vi.advanceTimersByTime(5_000)
  expect(said(recorder)).toEqual(['opened c ->working'])
  recorder.dispose()
  expect(readFileSync(path).includes(secret)).toBe(false)
})

it('starts a new record after a write it could not keep, so readers hear of the gap', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const machine = host()
  const recorder = machine.start()
  machine.set(row('a'))
  const { position } = recorder.read({ limit: 0 })
  const other = new SyncDatabase(path)
  other.exec('BEGIN IMMEDIATE')
  machine.set(row('a', { state: 'done' }))
  vi.advanceTimersByTime(150)
  other.exec('COMMIT')
  other.close()
  expect(warn).toHaveBeenCalledTimes(1)
  machine.set(row('a', { state: 'working' }))
  expect(recorder.read({ after: position, limit: 1 }).lost).toBe('replaced')
  recorder.dispose()
  warn.mockRestore()
})
