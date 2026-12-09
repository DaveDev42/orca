import { describe, expect, it } from 'vitest'
import { resolveForkRelayProxy } from './env-proxy-transport'
import { relayProxyUrl } from './relay-proxy-config'

const RELAY_URL = 'wss://relay.example.com/x'

describe('relayProxyUrl', () => {
  it('reads ORCA_RELAY_PROXY, and nothing when unset or blank', () => {
    expect(relayProxyUrl({ ORCA_RELAY_PROXY: ' socks5h://127.0.0.1:1080 ' })).toBe(
      'socks5h://127.0.0.1:1080'
    )
    expect(relayProxyUrl({ PATH: '/bin' })).toBeUndefined()
    expect(relayProxyUrl({ ORCA_RELAY_PROXY: '  ' })).toBeUndefined()
  })
})

describe('resolveForkRelayProxy', () => {
  it('uses ORCA_RELAY_PROXY when the environment names no proxy', () => {
    const env = { ORCA_RELAY_PROXY: 'socks5h://127.0.0.1:1080' }
    expect(resolveForkRelayProxy(RELAY_URL, env)?.url).toBe('socks5h://127.0.0.1:1080')
    expect(
      resolveForkRelayProxy(RELAY_URL, { ORCA_RELAY_PROXY: 'http://proxy.corp:8080' })?.url
    ).toBe('http://proxy.corp:8080')
  })

  it('leaves an HTTP(S) proxy from the environment to upstream, even with ORCA_RELAY_PROXY set', () => {
    const env = { ORCA_RELAY_PROXY: 'socks5h://127.0.0.1:1080', https_proxy: 'http://corp:3128' }
    expect(resolveForkRelayProxy(RELAY_URL, env)).toBeNull()
    expect(resolveForkRelayProxy(RELAY_URL, { HTTPS_PROXY: 'https://corp:3129' })).toBeNull()
  })

  it('keeps a SOCKS proxy from the environment', () => {
    expect(resolveForkRelayProxy(RELAY_URL, { ALL_PROXY: 'socks5://127.0.0.1:1080' })?.scheme).toBe(
      'socks5'
    )
  })

  it('honors NO_PROXY for ORCA_RELAY_PROXY', () => {
    const env = { ORCA_RELAY_PROXY: 'socks5h://127.0.0.1:1080', NO_PROXY: '.example.com' }
    expect(resolveForkRelayProxy(RELAY_URL, env)).toBeNull()
  })

  it('is null without any proxy', () => {
    expect(resolveForkRelayProxy(RELAY_URL, {})).toBeNull()
  })
})
