import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { KnownRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import {
  readSessionEventHosts,
  sendsSessionEvents,
  sessionEventHostsFile
} from '#shared/remote-runtime/host-store/session-event-hosts'
import { setSessionEventHost } from './session-event-host-switch'

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'session-event-hosts-'))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

const server = (id: string, publicKeyB64: string): KnownRuntimeEnvironment =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the switch reads only the ID and the preferred endpoint.
  ({
    id,
    name: id,
    preferredEndpointId: 'x',
    endpoints: [{ id: 'x', endpoint: 'ws://127.0.0.1:1', deviceToken: 't', publicKeyB64 }]
  }) as never

const on = (environment: KnownRuntimeEnvironment): boolean =>
  sendsSessionEvents(readSessionEventHosts(directory), environment)

it('is off until set, per server, and off again when the entry is paired with another computer', () => {
  const a = server('a', 'key-a')
  const b = server('b', 'key-b')
  expect(on(a)).toBe(false)
  setSessionEventHost(directory, [a, b], 'a', true)
  expect([on(a), on(b), on(server('a', 'other-key'))]).toEqual([true, false, false])
  setSessionEventHost(directory, [a, b], 'b', true)
  setSessionEventHost(directory, [a, b], 'a', false)
  expect([on(a), on(b)]).toEqual([false, true])
  // An ID nobody saved turns nothing on.
  setSessionEventHost(directory, [a, b], 'nobody', true)
  expect(Object.keys(readSessionEventHosts(directory))).toEqual(['b'])
  writeFileSync(sessionEventHostsFile(directory), '{broken')
  expect(on(b)).toBe(false)
})
