// Fork: kept apart from env-proxy-transport so modules that only fetch (and the phone app's type
// graph, which reaches some of them) do not load the Node-only WebSocket tunnel.
import type WebSocket from 'ws'
import { createEnvProxiedWebSocket } from '../../shared/network/websocket/env-proxy-websocket-agent'
import { envProxyWsAgent, resolveForkRelayProxy } from './env-proxy-transport'

/**
 * Outbound relay/connector WebSocket: the fork's proxy when it covers the URL (a SOCKS agent, or an
 * HTTP(S) ORCA_RELAY_PROXY through createEnvProxiedWebSocket's CONNECT tunnel); otherwise upstream's
 * createEnvProxiedWebSocket with the environment as is.
 */
export function createProxyAwareWebSocket(
  url: string,
  options: NonNullable<Parameters<typeof createEnvProxiedWebSocket>[1]>,
  env: NodeJS.ProcessEnv = process.env
): WebSocket {
  const proxy = resolveForkRelayProxy(url, env)
  if (!proxy) {
    return createEnvProxiedWebSocket(url, options, env)
  }
  const agent = envProxyWsAgent(url, env)
  return agent
    ? createEnvProxiedWebSocket(url, { ...options, agent }, env)
    : createEnvProxiedWebSocket(url, options, { HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url })
}
