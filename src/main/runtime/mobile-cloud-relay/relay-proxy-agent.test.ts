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
    ping(): void {}
    send(): void {}
    close(): void {}
    terminate(): void {}
  }
  return { default: FakeWebSocket, WebSocket: FakeWebSocket }
})

import { Agent as HttpsAgent } from 'node:https'
import { SocksProxyAgent } from 'socks-proxy-agent'
import { RelayControlClient } from './control-channel/relay-control-client'
import { CloudRelayTransport } from '../rpc/transports/relay-transport'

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

function startControlSocket(): void {
  const client = new RelayControlClient({
    cellUrl: 'https://cell.onorca.dev',
    relayJwt: 'jwt',
    relayHostId: 'host',
    assignmentEpoch: 1,
    identity: { userId: 'u', profileId: 'p', organizationId: 'o' },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the proxy-agent tests never touch the keypair.
    keypair: {} as never,
    appVersion: '1.0.0',
    onConnectionOpen: vi.fn(),
    onDrain: vi.fn(),
    onClose: vi.fn()
  })
  void client.connect().catch(() => {})
}

async function startDataSocket(): Promise<void> {
  const transport = new CloudRelayTransport({
    cellUrl: 'https://cell.onorca.dev',
    relayHostId: 'AbCdEf0123_-xyZ9',
    generation: 1,
    onConnectionClosed: vi.fn()
  })
  await transport.start()
  void transport
    .openConnection({
      connId: 'c1',
      connTicket: 't',
      kind: 'resume',
      relayDeviceId: 'd',
      attachDeadlineMs: 10
    })
    .catch(() => {})
}

describe('relay sockets and proxy env', () => {
  afterEach(() => {
    constructed.length = 0
    vi.unstubAllEnvs()
  })

  function clearProxyEnv(): void {
    for (const name of PROXY_VARS) {
      vi.stubEnv(name, '')
    }
  }

  it('dials both relay sockets directly when no proxy env is set', async () => {
    clearProxyEnv()
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    const [control, data] = constructed
    expect(control.options).not.toHaveProperty('agent')
    // Direct data dials reuse upstream's shared TLS agent for session tickets.
    expect(data.options.agent).toBeInstanceOf(HttpsAgent)
  })

  it('passes the proxy agent to both relay sockets when ALL_PROXY is socks5', async () => {
    clearProxyEnv()
    vi.stubEnv('ALL_PROXY', 'socks5://127.0.0.1:1080')
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeInstanceOf(SocksProxyAgent)
    }
  })

  it("leaves an http proxy from the environment to upstream's HTTP CONNECT agent", async () => {
    clearProxyEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.corp:8080')
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeDefined()
      expect(options.agent).not.toBeInstanceOf(SocksProxyAgent)
      expect(options.agent).not.toBeInstanceOf(HttpsAgent)
    }
  })

  it('uses ORCA_RELAY_PROXY for both relay sockets without exporting it as a proxy variable', async () => {
    clearProxyEnv()
    vi.stubEnv('ORCA_RELAY_PROXY', 'socks5h://127.0.0.1:1080')
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeInstanceOf(SocksProxyAgent)
    }
    expect(process.env.ALL_PROXY).toBe('')
  })

  it('tunnels an http ORCA_RELAY_PROXY with the HTTP CONNECT agent', async () => {
    clearProxyEnv()
    vi.stubEnv('ORCA_RELAY_PROXY', 'http://proxy.corp:8080')
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    for (const { options } of constructed) {
      expect(options.agent).toBeDefined()
      expect(options.agent).not.toBeInstanceOf(SocksProxyAgent)
      expect(options.agent).not.toBeInstanceOf(HttpsAgent)
    }
  })

  it('keeps relay sockets direct for NO_PROXY hosts', async () => {
    clearProxyEnv()
    vi.stubEnv('ALL_PROXY', 'socks5://127.0.0.1:1080')
    vi.stubEnv('NO_PROXY', '.onorca.dev')
    startControlSocket()
    await startDataSocket()

    expect(constructed).toHaveLength(2)
    const [control, data] = constructed
    expect(control.options).not.toHaveProperty('agent')
    // Direct data dials reuse upstream's shared TLS agent for session tickets.
    expect(data.options.agent).toBeInstanceOf(HttpsAgent)
  })
})
