import { expect, it, vi } from 'vitest'
import type { SavedEventServers } from '#shared/remote-runtime/host-store/session-event-host-names'
import { agentEventHosts } from './agent-event-hosts'

const saved = (on: string[]): SavedEventServers => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: hosts are chosen by id and name alone.
  environments: [
    { id: 'e1', name: 'Build server' },
    { id: 'wsl:ubuntu', name: 'Ubuntu (WSL)' },
    { id: 'e2', name: 'twin' },
    { id: 'e3', name: 'twin' }
  ] as never,
  sends: ({ id }) => on.includes(id)
})

function resolve(
  flags: Record<string, string>,
  { on = ['e1', 'wsl:ubuntu'], client = {}, cursor = [] as string[] } = {}
) {
  const context = {
    flags: new Map(Object.entries(flags)),
    client: { environmentSelector: null, isRemote: false, ...client }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two client fields are read.
  return agentEventHosts(context as never, cursor, async () => saved(on)).then((hosts) =>
    hosts.map(({ id }) => id)
  )
}

it('takes local, names, IDs and the ID form agent list prints, each once', async () => {
  expect(await resolve({})).toEqual(['local'])
  expect(await resolve({ hosts: 'local, build SERVER,e1,runtime:e1,Ubuntu (WSL)' })).toEqual([
    'local',
    'runtime:e1',
    'runtime:wsl%3Aubuntu'
  ])
  expect(await resolve({}, { cursor: ['local', 'e1'] })).toEqual(['local', 'runtime:e1'])
  await expect(resolve({ hosts: 'nope' })).rejects.toThrow('No saved server is named "nope"')
  await expect(resolve({ hosts: 'twin' })).rejects.toThrow('e2, e3')
  await expect(resolve({ hosts: ' , ' })).rejects.toThrow('at least one host')
  await expect(resolve({ hosts: 'local', environment: 'x' })).rejects.toThrow('not both')
})

it('expands * only to servers that are on, and refuses one that is off however it is named', async () => {
  expect(await resolve({ hosts: '*' }, { on: ['e1'] })).toEqual(['local', 'runtime:e1'])
  expect(await resolve({ hosts: '*' }, { on: [] })).toEqual(['local'])
  await expect(resolve({ hosts: '*wsl*' }, { on: ['e1'] })).rejects.toThrow('No saved server')
  const off = { on: [] }
  for (const name of ['Build server', 'e1', 'runtime:e1']) {
    await expect(resolve({ hosts: `local,${name}` }, off)).rejects.toThrow('are off')
  }
  await expect(resolve({}, { ...off, cursor: ['e1'] })).rejects.toThrow('are off')
  await expect(resolve({}, { ...off, client: { environmentSelector: 'e1' } })).rejects.toThrow(
    'are off'
  )
  await expect(resolve({}, { client: { isRemote: true } })).rejects.toThrow('pairing code')
})

it('stops allowing a server the moment it is turned off', async () => {
  const readSaved = vi.fn(async () => saved(['e1']))
  const [host] = await agentEventHosts(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two client fields are read.
    {
      flags: new Map([['hosts', 'e1']]),
      client: { environmentSelector: null, isRemote: false }
    } as never,
    [],
    readSaved
  )
  expect(await host!.allowed()).toBe(true)
  readSaved.mockResolvedValue(saved([]))
  expect(await host!.allowed()).toBe(false)
})
