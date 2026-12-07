import type { Agent } from 'node:http'
import type WebSocket from 'ws'
import { createEnvProxiedWebSocket } from '../../../../shared/network/websocket/env-proxy-websocket-agent'
import { createProxyAwareWebSocket } from '../../../network/env-proxy-websocket'
import { RELAY_HOST_CAPABILITY_HEADERS } from './relay-control-protocol'

/**
 * With an agent (upstream's routed agent) the socket follows it. Without one it takes the fork's
 * env-proxy route: an HTTP(S) proxy through CONNECT, a SOCKS proxy through a SOCKS agent.
 */
export function createRelayControlSocket(url: string, relayJwt: string, agent?: Agent): WebSocket {
  const options = {
    headers: { authorization: `Bearer ${relayJwt}`, ...RELAY_HOST_CAPABILITY_HEADERS },
    perMessageDeflate: false,
    maxPayload: 64 * 1024
  }
  return agent
    ? createEnvProxiedWebSocket(url, { ...options, agent })
    : createProxyAwareWebSocket(url, options)
}
