import { afterEach, describe, expect, it, vi } from 'vitest'

const constructed = vi.hoisted(() => {
  const list: { url: string; options: Record<string, unknown> }[] = []
  return list
})

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeWebSocket extends EventEmitter {
    constructor(url: string, options: Record<string, unknown>) {
      super()
      constructed.push({ url, options })
    }
    close(): void {}
    terminate(): void {}
  }
  return { default: FakeWebSocket, WebSocket: FakeWebSocket }
})

vi.mock('../../network/websocket-proxy-route', () => ({
  resolveWebSocketProxy: async () => null
}))

import { SocksProxyAgent } from 'socks-proxy-agent'
import { RoutedWebSocketAgent } from '../../../shared/network/websocket/routed-websocket-agent'
import { createRelayNetworkRoutes } from './relay-network-routes'

const PROXY_VARS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'NO_PROXY',
  'no_proxy',
  'ORCA_RELAY_PROXY'
]

function dialBoth(): void {
  const routes = createRelayNetworkRoutes(async () => null)
  routes.createControlSocket('wss://cell.onorca.dev/v1/host', 'jwt')
  routes.createDataSocket('wss://cell.onorca.dev/v1/data', { 'x-test': '1' })
}

describe('relay network routes with the fork proxy', () => {
  afterEach(() => {
    constructed.length = 0
    vi.unstubAllEnvs()
  })

  function clearProxyEnv(): void {
    for (const name of PROXY_VARS) {
      vi.stubEnv(name, '')
    }
  }

  it("uses upstream's routed agent when no env proxy or ORCA_RELAY_PROXY is set", () => {
    clearProxyEnv()
    dialBoth()
    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeInstanceOf(RoutedWebSocketAgent)
    }
  })

  it('keeps ORCA_RELAY_PROXY on both relay sockets through a SOCKS agent', () => {
    clearProxyEnv()
    vi.stubEnv('ORCA_RELAY_PROXY', 'socks5h://127.0.0.1:21080')
    dialBoth()
    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeInstanceOf(SocksProxyAgent)
    }
    expect(process.env.ALL_PROXY).toBe('')
  })

  it('lets a NO_PROXY relay host fall back to the routed agent', () => {
    clearProxyEnv()
    vi.stubEnv('ORCA_RELAY_PROXY', 'socks5h://127.0.0.1:21080')
    vi.stubEnv('NO_PROXY', '.onorca.dev')
    dialBoth()
    for (const { options } of constructed) {
      expect(options.agent).toBeInstanceOf(RoutedWebSocketAgent)
    }
  })
})
