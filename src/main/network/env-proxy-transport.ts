import type { Agent as HttpAgent } from 'node:http'
import tls from 'node:tls'
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici'
import { SocksClient, type SocksProxy } from 'socks'
import { SocksProxyAgent } from 'socks-proxy-agent'
import type WebSocket from 'ws'
import { createEnvProxiedWebSocket } from '../../shared/network/websocket/env-proxy-websocket-agent'
import { resolveEnvProxy, type EnvProxy } from './env-proxy'
import { mainSessionFetch } from './main-session-fetch'
import { relayProxyEnv } from './relay-proxy-config'

// Why: Electron's main process ignores proxy env vars for fetch (and `ws` always does).
// Only the Orca account/relay calls opt in here. The embedded browser (Chromium session)
// and local sockets never go through this module.

const dispatchers = new Map<string, Dispatcher>()

function socksProxyOf(proxy: EnvProxy): SocksProxy {
  const url = new URL(proxy.url)
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port) || 1080,
    type: proxy.scheme === 'socks4' ? 4 : 5,
    userId: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined
  }
}

function createSocksDispatcher(proxy: EnvProxy): Dispatcher {
  const socksProxy = socksProxyOf(proxy)
  return new Agent({
    connect: (options, callback) => {
      const port = Number(options.port) || (options.protocol === 'https:' ? 443 : 80)
      // Why: socks5h/socks4a hand the hostname to the proxy; plain socks5 would resolve locally,
      // which defeats a tunnel that exists because direct traffic is blocked. Always send the name.
      SocksClient.createConnection({
        proxy: socksProxy,
        command: 'connect',
        destination: { host: options.hostname, port }
      }).then(
        ({ socket }) => {
          if (options.protocol !== 'https:') {
            callback(null, socket)
            return
          }
          const secure = tls.connect({
            socket,
            servername: options.servername ?? options.hostname
          })
          secure.once('secureConnect', () => callback(null, secure))
          secure.once('error', (error) => callback(error, null))
        },
        (error: Error) => callback(error, null)
      )
    }
  })
}

function dispatcherFor(proxy: EnvProxy): Dispatcher {
  let dispatcher = dispatchers.get(proxy.url)
  if (!dispatcher) {
    dispatcher =
      proxy.scheme === 'http' || proxy.scheme === 'https'
        ? new ProxyAgent(proxy.url)
        : createSocksDispatcher(proxy)
    dispatchers.set(proxy.url, dispatcher)
  }
  return dispatcher
}

/**
 * A fetch that tunnels through the env-configured proxy for each URL, or null when the
 * environment names no proxy at all (callers then keep using the global fetch unchanged).
 */
export function createEnvProxyFetch(env: NodeJS.ProcessEnv = relayProxyEnv()): typeof fetch | null {
  if (!hasProxyEnv(env)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: undici's fetch takes the same request shapes as the global fetch; only the nominal types differ.
  return ((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input : input.url
    const proxy = resolveEnvProxy(url, env)
    if (!proxy) {
      return globalThis.fetch(input, init)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: undici's fetch takes the same request shapes as the global fetch; only the nominal types differ.
    return undiciFetch(input as never, { ...(init as object), dispatcher: dispatcherFor(proxy) })
  }) as typeof fetch
}

/** fetch for account and relay HTTP calls: env-proxy aware when the env names a proxy. */
export function accountRelayFetch(): typeof fetch {
  return createEnvProxyFetch() ?? globalThis.fetch
}

/**
 * fetch for the account and relay calls upstream sends through the Chromium session (Orca's proxy
 * setting, then the OS proxy): an env or ORCA_RELAY_PROXY proxy still wins, since the session does
 * not read the environment and cannot be handed a proxy only these calls use.
 */
export function sessionRelayFetch(): typeof fetch {
  return createEnvProxyFetch() ?? mainSessionFetch
}

/** True when the env or ORCA_RELAY_PROXY names a proxy for this URL (fork route wins). */
export function relayEnvProxyApplies(
  url: string,
  env: NodeJS.ProcessEnv = relayProxyEnv()
): boolean {
  return resolveEnvProxy(url, env) !== null
}

/**
 * SOCKS `ws` agent for one relay socket URL, or undefined. HTTP and HTTPS proxies are left to
 * createEnvProxiedWebSocket, which tunnels them with HTTP CONNECT; it does not speak SOCKS.
 */
export function envProxyWsAgent(
  url: string,
  env: NodeJS.ProcessEnv = relayProxyEnv()
): HttpAgent | undefined {
  const proxy = resolveEnvProxy(url, env)
  if (!proxy || proxy.scheme === 'http' || proxy.scheme === 'https') {
    return undefined
  }
  // Names go to the proxy to resolve, same as the fetch path above.
  // socks5 -> socks5h and socks4 -> socks4a (same "://..." suffix after the 6-char scheme).
  const remoteDns =
    proxy.scheme === 'socks5'
      ? `socks5h${proxy.url.slice(6)}`
      : proxy.scheme === 'socks4'
        ? `socks4a${proxy.url.slice(6)}`
        : proxy.url
  return new SocksProxyAgent(remoteDns)
}

/** Spread into ws options: adds a SOCKS agent when one applies, nothing otherwise. */
export function envProxyWsOptions(
  url: string,
  env: NodeJS.ProcessEnv = relayProxyEnv()
): { agent?: HttpAgent } {
  const agent = envProxyWsAgent(url, env)
  return agent ? { agent } : {}
}

/**
 * Outbound relay/connector WebSocket: a SOCKS proxy from the environment gets a SOCKS agent,
 * an HTTP(S) proxy goes through createEnvProxiedWebSocket's CONNECT tunnel, otherwise direct.
 */
export function createProxyAwareWebSocket(
  url: string,
  options: NonNullable<Parameters<typeof createEnvProxiedWebSocket>[1]>,
  env: NodeJS.ProcessEnv = relayProxyEnv()
): WebSocket {
  return createEnvProxiedWebSocket(url, { ...options, ...envProxyWsOptions(url, env) }, env)
}

function hasProxyEnv(env: NodeJS.ProcessEnv): boolean {
  // Same rule as readVar: an empty lowercase value falls through to the uppercase one.
  return ['http_proxy', 'https_proxy', 'all_proxy'].some(
    (name) => Boolean(env[name]?.trim()) || Boolean(env[name.toUpperCase()]?.trim())
  )
}
