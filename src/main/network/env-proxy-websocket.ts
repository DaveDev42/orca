// Fork: kept apart from env-proxy-transport so modules that only fetch (and the phone app's type
// graph, which reaches some of them) do not load the Node-only WebSocket tunnel.
import type WebSocket from 'ws'
import { createEnvProxiedWebSocket } from '../../shared/network/websocket/env-proxy-websocket-agent'
import { envProxyWsOptions } from './env-proxy-transport'
import { relayProxyEnv } from './relay-proxy-config'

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
