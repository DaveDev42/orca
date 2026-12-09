import type { Agent as HttpAgent } from 'node:http'
import tls from 'node:tls'
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici'
import { SocksClient, type SocksProxy } from 'socks'
import { SocksProxyAgent } from 'socks-proxy-agent'
import { resolveEnvProxy, type EnvProxy } from './env-proxy'
import { mainSessionFetch } from './main-session-fetch'
import { relayProxyUrl } from './relay-proxy-config'

// Why: upstream (#53340, #58264) routes Orca Cloud and Relay calls through HTTP(S) proxies from the
// environment and the app's proxy setting. The fork keeps only what upstream cannot speak: a SOCKS
// proxy from the environment, and ORCA_RELAY_PROXY (any scheme), which only these calls read. The
// embedded browser (Chromium session) and local sockets never go through this module.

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

function isSocks(proxy: EnvProxy): boolean {
  return proxy.scheme !== 'http' && proxy.scheme !== 'https'
}

function noProxyOf(env: NodeJS.ProcessEnv): Record<string, string> {
  const list = env.no_proxy?.trim() || env.NO_PROXY?.trim()
  return list ? { NO_PROXY: list } : {}
}

/**
 * The proxy the fork route uses for `url`, or null when upstream's route applies. An inherited
 * proxy variable wins as before, but only a SOCKS one stays with the fork; without one,
 * ORCA_RELAY_PROXY applies to these calls only (child processes never see it).
 */
export function resolveForkRelayProxy(
  url: string | URL,
  env: NodeJS.ProcessEnv = process.env
): EnvProxy | null {
  if (hasProxyEnv(env)) {
    const inherited = resolveEnvProxy(url, env)
    return inherited && isSocks(inherited) ? inherited : null
  }
  const relay = relayProxyUrl(env)
  return relay ? resolveEnvProxy(url, { ALL_PROXY: relay, ...noProxyOf(env) }) : null
}

function hasForkRelayProxy(env: NodeJS.ProcessEnv): boolean {
  if (!hasProxyEnv(env)) {
    return relayProxyUrl(env) !== undefined
  }
  return ['http_proxy', 'https_proxy', 'all_proxy'].some((name) =>
    /^socks/i.test(env[name]?.trim() || env[name.toUpperCase()]?.trim() || '')
  )
}

/**
 * A fetch that tunnels through the fork's proxy for each URL (falling back to `fallback` for URLs
 * it does not cover), or null when no fork proxy is configured, so callers keep upstream's fetch.
 */
export function createEnvProxyFetch(
  env: NodeJS.ProcessEnv = process.env,
  fallback: typeof fetch = globalThis.fetch
): typeof fetch | null {
  if (!hasForkRelayProxy(env)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: undici's fetch takes the same request shapes as the global fetch; only the nominal types differ.
  return ((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input : input.url
    const proxy = resolveForkRelayProxy(url, env)
    if (!proxy) {
      return fallback(input, init)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: undici's fetch takes the same request shapes as the global fetch; only the nominal types differ.
    return undiciFetch(input as never, { ...(init as object), dispatcher: dispatcherFor(proxy) })
  }) as typeof fetch
}

/** fetch for account and relay HTTP calls: the fork's proxy when one is configured. */
export function accountRelayFetch(): typeof fetch {
  return createEnvProxyFetch() ?? globalThis.fetch
}

/**
 * fetch for the account and relay calls upstream sends through the Chromium session (Orca's proxy
 * setting, then the OS proxy): a fork proxy (SOCKS or ORCA_RELAY_PROXY) still wins, since the
 * session cannot be handed a proxy only these calls use.
 */
export function sessionRelayFetch(): typeof fetch {
  return createEnvProxyFetch(process.env, mainSessionFetch) ?? mainSessionFetch
}

/** True when the fork's proxy covers this URL (fork route wins over upstream's routed agent). */
export function relayEnvProxyApplies(url: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveForkRelayProxy(url, env) !== null
}

/**
 * SOCKS `ws` agent for one relay socket URL, or undefined. An HTTP(S) ORCA_RELAY_PROXY is left to
 * createEnvProxiedWebSocket (env-proxy-websocket.ts), which tunnels it with HTTP CONNECT.
 */
export function envProxyWsAgent(
  url: string,
  env: NodeJS.ProcessEnv = process.env
): HttpAgent | undefined {
  const proxy = resolveForkRelayProxy(url, env)
  if (!proxy || !isSocks(proxy)) {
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
  env: NodeJS.ProcessEnv = process.env
): { agent?: HttpAgent } {
  const agent = envProxyWsAgent(url, env)
  return agent ? { agent } : {}
}

function hasProxyEnv(env: NodeJS.ProcessEnv): boolean {
  // Same rule as readVar: an empty lowercase value falls through to the uppercase one.
  return ['http_proxy', 'https_proxy', 'all_proxy'].some(
    (name) => Boolean(env[name]?.trim()) || Boolean(env[name.toUpperCase()]?.trim())
  )
}
