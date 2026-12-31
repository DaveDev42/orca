import { describe, expect, it } from 'vitest'
import type {
  AgentEvent,
  AgentEventAgent
} from '#shared/agent-conversations/events/agent-event-contracts'
import type { AutomationAgentTrigger } from '#shared/automation-agent-triggers'
import { AgentTriggerFollower } from './agent-trigger-follower'
import { AgentTriggerPlaces } from './agent-trigger-places'
import type { AgentTriggerState, PendingAgentRun } from './agent-trigger-state'

const HOST = { key: 'env', environmentId: 'env', name: 'Build server' }
const RULE: AutomationAgentTrigger = {
  id: 'rule',
  source: 'agent',
  event: 'status',
  states: ['waiting'],
  hosts: ['*']
}

/** A host's record on a clock that moves only while a request waits. */
class FakeHost {
  now = 1_000_000
  record = 'r1'
  first = 1
  requests = 0
  readonly events: AgentEvent[] = []
  readonly open = new Map<string, AgentEventAgent>()
  readonly later: { at: number; happen: () => void }[] = []

  constructor(readonly stopAt: number) {}

  enter(session: string, state: AgentEventAgent['state']): void {
    const agent = { paneKey: session, orcaSessionId: session, state, title: session } as never
    this.open.set(session, agent)
    this.events.push({
      seq: this.events.length + 1,
      at: this.now,
      kind: 'status',
      previousState: 'working',
      entered: true,
      agent
    })
  }
}

type Setup = {
  rules?: AutomationAgentTrigger[]
  automations?: string[]
  own?: (session: string) => boolean
  switchedOn?: () => boolean
  deliver?: (run: PendingAgentRun) => Promise<void>
}

async function follow(host: FakeHost, saved: AgentTriggerState, setup: Setup = {}) {
  const stop = new AbortController()
  const started: string[] = []
  const file = { state: saved }
  const follower = new AgentTriggerFollower(HOST, {
    listeners: async () =>
      (setup.switchedOn?.() ?? true)
        ? (setup.automations ?? ['a']).map((id) => ({
            automation: { id, botId: 'bot', createdAt: 0 },
            rules: setup.rules ?? [RULE]
          }))
        : [],
    places: new AgentTriggerPlaces(saved, async (state) => {
      file.state = state
      return true
    }),
    reads: {
      agents: async () => ({ agents: [...host.open.values()], unavailable: [] }) as never,
      events: async ({ after, waitMs }) => {
        host.requests += 1
        if (host.requests > 500) {
          throw new Error('spins')
        }
        const position = () => ({ record: host.record, seq: host.events.length })
        if (!after) {
          return { position: position(), events: [], more: false }
        }
        if (after.record !== host.record || after.seq < host.first - 1) {
          return { position: position(), events: [], more: false, lost: 'replaced' }
        }
        if (waitMs && after.seq === host.events.length) {
          const until = host.now + waitMs
          const next = host.later[0]
          host.now = Math.min(until, next?.at ?? until, host.stopAt)
          if (next && next.at <= until) {
            host.later.shift()
            next.happen()
          }
          if (host.now >= host.stopAt) {
            stop.abort()
          }
        }
        return { position: position(), events: host.events.slice(after.seq), more: false }
      }
    },
    owners: async () => [],
    ownSessions: () => (_automation, agent) => setup.own?.(agent.paneKey) ?? false,
    deliver: async (id, run) => {
      await setup.deliver?.(run)
      started.push(`${id} ${run.paneKey || 'lost'} +${(host.now - 1_000_000) / 1000}s`)
    },
    now: () => host.now
  })
  await follower.follow(stop.signal)
  await new Promise((resolve) => setImmediate(resolve))
  return { started, file }
}

const at = (seconds: number) => 1_000_000 + seconds * 1000

describe('AgentTriggerFollower', () => {
  it('starts a run only for a session still waiting 30 seconds later', async () => {
    const host = new FakeHost(at(120))
    host.later.push(
      { at: at(5), happen: () => host.enter('answered', 'waiting') },
      { at: at(6), happen: () => host.enter('left', 'waiting') },
      { at: at(20), happen: () => host.enter('answered', 'working') }
    )
    expect((await follow(host, {})).started).toEqual(['a left +36s'])
  })

  it('starts nothing for the bot and its own work', async () => {
    const host = new FakeHost(at(120))
    host.later.push({ at: at(5), happen: () => host.enter('own', 'waiting') })
    expect((await follow(host, {}, { own: () => true })).started).toEqual([])
  })

  it('hands over what happened while Orca was stopped, folding a session into its latest', async () => {
    const host = new FakeHost(at(120))
    host.enter('s', 'waiting')
    host.enter('s', 'working')
    host.enter('s', 'waiting')
    const saved = { a: { env: { record: 'r1', seq: 0, pending: [] } } }
    const first = await follow(host, saved)
    expect(first.started).toEqual(['a s +30s'])
    const again = new FakeHost(at(120))
    again.events.push(...host.events)
    expect((await follow(again, first.file.state)).started).toEqual([])
  })

  it('keeps an owed run in the file until the automation has it', async () => {
    const host = new FakeHost(at(40))
    host.later.push({ at: at(5), happen: () => host.enter('s', 'waiting') })
    const failed = await follow(host, {}, { deliver: () => Promise.reject(new Error('disk full')) })
    expect(failed.file.state.a?.env?.pending).toHaveLength(1)
    const next = new FakeHost(at(200))
    next.events.push(...host.events)
    expect((await follow(next, failed.file.state)).started).toEqual(['a s +95s'])
  })

  it('takes each matching session once when the record is gone, beside a listener not lost', async () => {
    const host = new FakeHost(at(120))
    host.record = 'r2'
    host.enter('open', 'waiting')
    const saved = {
      a: { env: { record: 'r1', seq: 7, pending: [] } },
      b: { env: { record: 'r2', seq: 1, pending: [] } }
    }
    const { started } = await follow(host, saved, { automations: ['b', 'a'] })
    expect(started).toEqual(['a open +30s'])
  })

  it('says a rule without states lost its events', async () => {
    const host = new FakeHost(at(60))
    host.record = 'r2'
    const saved = { a: { env: { record: 'r1', seq: 7, pending: [] } } }
    const { started } = await follow(host, saved, { rules: [{ ...RULE, states: undefined }] })
    expect(started).toEqual(['a lost +0s'])
  })

  it('never connects to a server switched off, and stops once it is', async () => {
    const off = new FakeHost(at(120))
    await follow(off, {}, { switchedOn: () => false })
    expect(off.requests).toBe(0)
    const host = new FakeHost(at(600))
    host.later.push({ at: at(5), happen: () => host.enter('s', 'waiting') })
    const { started } = await follow(host, {}, { switchedOn: () => host.now < at(5) })
    expect(started).toEqual([])
    expect(host.now).toBe(at(5))
  })

  it('waits with one request for all its automations', async () => {
    const host = new FakeHost(at(600))
    await follow(host, {}, { automations: ['a', 'b', 'c'] })
    expect(host.requests).toBeLessThan(15)
  })
})
