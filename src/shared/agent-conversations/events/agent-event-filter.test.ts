import { expect, it } from 'vitest'
import type { AgentEvent, AgentEventAgent } from './agent-event-contracts'
import {
  agentEventMatchesFilter,
  agentMatchesFilter,
  matchesPattern,
  splitFilterValues,
  type AgentEventFilter
} from './agent-event-filter'

const agent = (over: Partial<AgentEventAgent> = {}): AgentEventAgent => ({
  orcaSessionId: 's1',
  kind: 'chat',
  agent: 'claude',
  state: 'waiting',
  worktreeId: 'r1::/work/api/fix',
  workspace: 'fix',
  repo: 'API',
  path: '/work/api/fix',
  paneKey: 'p1',
  title: 'Release 1.2 (final)',
  updatedAt: 1,
  ...over
})

it.each([
  ['release*', 'Release 1.2 (final)', true],
  ['*1.2*', 'Release 1.2 (final)', true],
  ['1.2', 'Release 1.2 (final)', false],
  // Not a regular expression: the dot and the brackets are themselves.
  ['release 1?2*', 'Release 1.2 (final)', false],
  ['*(final)', 'Release 1.2 (final)', true],
  ['a*a', 'a', false],
  ['*', '', true],
  ['배포*', '배포 준비'.normalize('NFD'), true]
])('%s on "%s" is %s', (pattern, value, expected) => {
  expect(matchesPattern(pattern, value)).toBe(expected)
})

it('needs every key and any value of a key', () => {
  const matches = (filter: AgentEventFilter, over: Partial<AgentEventAgent> = {}): boolean =>
    agentMatchesFilter(filter, agent(over))
  expect(matches({ projects: splitFilterValues('web, api'), states: ['waiting'] })).toBe(true)
  expect(matches({ projects: ['api'], states: ['done'] })).toBe(false)
  expect(matches({ titles: ['*'] }, { title: null })).toBe(false)
  expect(matches({ paths: ['/work/api'] })).toBe(true)
  expect(matches({ paths: ['/work/ap'] })).toBe(false)
  expect(matches({ paths: ['c:\\work\\*'] }, { path: 'C:/Work/x' })).toBe(true)
  expect(matches({ except: ['s1'] })).toBe(false)
  expect(matches({ owners: ['nobody'] })).toBe(false)
  expect(
    agentMatchesFilter(
      { owners: ['help*'], items: [7] },
      {
        ...agent(),
        owner: { id: 'b1', name: 'Helper' },
        items: [3, 7]
      }
    )
  ).toBe(true)
})

it('hears a state only when it is entered, and a session that gains the name asked for', () => {
  const hears = (filter: AgentEventFilter, over: Partial<AgentEvent>): boolean =>
    agentEventMatchesFilter(filter, { kind: 'status', entered: true, agent: agent(), ...over })
  const waiting = { states: ['waiting'] }
  expect(hears(waiting, {})).toBe(true)
  expect(hears(waiting, { entered: false })).toBe(false)
  expect(hears(waiting, { kind: 'closed', entered: false })).toBe(false)
  expect(hears({}, { kind: 'closed', entered: false })).toBe(true)

  const named = { kind: 'named' as const, entered: false }
  expect(hears(waiting, { ...named, before: { title: null } })).toBe(false)
  expect(hears({ ...waiting, titles: ['release*'] }, { ...named, before: { title: null } })).toBe(
    true
  )
  // It already matched, so its reader has heard of it.
  expect(hears({ titles: ['release*'] }, { ...named, before: { title: 'Release' } })).toBe(false)
})
