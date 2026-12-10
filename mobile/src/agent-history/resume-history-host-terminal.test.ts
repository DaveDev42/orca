import { beforeEach, describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => new Map<string, string>())

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(stored.get(key) ?? null),
    setItem: (key: string, value: string) => {
      stored.set(key, value)
      return Promise.resolve()
    },
    removeItem: (key: string) => {
      stored.delete(key)
      return Promise.resolve()
    }
  }
}))

import { resumeHistorySessionInHostTerminal } from './resume-history-host-terminal'
import {
  readSessionViewOverridesPreference,
  saveDefaultSessionView,
  updateSessionViewOverride
} from '../storage/session-view-preferences'
import {
  subscribeSessionViewOverrides,
  withNewTabViewOverrides
} from '../storage/session-view-override-updates'
import { createFakeRpcClient } from '../mobile-web-shell/test-support/bridge-host-test-fakes'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

function recordingHost() {
  const requests: { method: string; params: unknown }[] = []
  const client: RpcClient = {
    ...createFakeRpcClient(),
    sendRequest: (method, params) => {
      requests.push({ method, params })
      const result =
        method === 'session.tabs.createTerminal'
          ? { tab: { type: 'terminal', id: 'tab-resumed', terminal: 'term-resumed' } }
          : { send: { accepted: true } }
      return Promise.resolve({ id: String(requests.length), ok: true, result })
    }
  }
  return { client, requests }
}

describe('history resume in a host terminal', () => {
  beforeEach(() => {
    stored.clear()
  })

  it('leaves the tab view to the host even when the phone opens agent sessions in chat', async () => {
    await saveDefaultSessionView('chat')
    const { client, requests } = recordingHost()

    const resumed = await resumeHistorySessionInHostTerminal({
      client,
      hostId: 'host-1',
      worktreeId: 'wt-1',
      launch: { command: 'claude --resume abc', launchAgent: 'claude' }
    })

    expect(resumed.id).toBe('tab-resumed')
    const create = requests.find((request) => request.method === 'session.tabs.createTerminal')
    expect(create?.params).not.toHaveProperty('viewMode')
  })

  it('records the terminal the host made so the phone chat default does not show it as chat', async () => {
    await saveDefaultSessionView('chat')
    await updateSessionViewOverride('host-1', 'wt-1', 'other-tab', 'chat')
    const { client } = recordingHost()

    await resumeHistorySessionInHostTerminal({
      client,
      hostId: 'host-1',
      worktreeId: 'wt-1',
      launch: { command: 'claude --resume abc', launchAgent: 'claude' }
    })

    const { overrides } = await readSessionViewOverridesPreference('host-1', 'wt-1')
    expect(overrides.get('tab-resumed')).toBe('terminal')
    expect(overrides.get('other-tab')).toBe('chat')
  })

  it('tells a mounted session screen about the resumed tab', async () => {
    const seen: string[] = []
    const stop = subscribeSessionViewOverrides('host-1', 'wt-1', (overrides) => {
      seen.push(overrides.get('tab-resumed') ?? 'none')
    })
    const { client } = recordingHost()

    await resumeHistorySessionInHostTerminal({
      client,
      hostId: 'host-1',
      worktreeId: 'wt-1',
      launch: { command: 'claude --resume abc', launchAgent: 'claude' }
    })
    stop()

    expect(seen).toEqual(['terminal'])
  })
})

describe('session view overrides written elsewhere', () => {
  it('adds only tabs the screen has no view for', () => {
    const current = new Map([['picked', 'chat' as const]])
    const next = withNewTabViewOverrides(
      current,
      new Map([
        ['picked', 'terminal' as const],
        ['resumed', 'terminal' as const]
      ])
    )
    expect(next).toEqual(
      new Map([
        ['picked', 'chat'],
        ['resumed', 'terminal']
      ])
    )
    expect(withNewTabViewOverrides(current, new Map([['picked', 'terminal' as const]]))).toBeNull()
  })
})
