import type { Agent as HttpsAgent } from 'node:https'
import type WebSocket from 'ws'
import { resolveEnvProxyUrlForWebSocket } from '../../../../shared/network/websocket/env-proxy-websocket-agent'
import { envProxyWsAgent } from '../../../network/env-proxy-transport'
import { createProxyAwareWebSocket } from '../../../network/env-proxy-websocket'
import { relayProxyEnv } from '../../../network/relay-proxy-config'

export const RELAY_MAX_MESSAGE_BYTES = 1024 * 1024

/**
 * Default CloudRelayTransport socket: no compression, 1 MiB frames, the upgrade headers, and the
 * env proxy when one applies. The shared TLS agent (session-ticket reuse) is used only on a direct
 * wss: dial, since a proxy needs its own agent.
 */
export function createRelayRpcSocket(
  url: string,
  headers?: Record<string, string>,
  tlsAgent?: HttpsAgent,
  // ORCA_RELAY_PROXY counts here as for every other account/relay call.
  env: NodeJS.ProcessEnv = relayProxyEnv()
): WebSocket {
  const direct =
    url.startsWith('wss:') &&
    resolveEnvProxyUrlForWebSocket(url, env) === null &&
    envProxyWsAgent(url, env) === undefined
  return createProxyAwareWebSocket(
    url,
    {
      perMessageDeflate: false,
      maxPayload: RELAY_MAX_MESSAGE_BYTES,
      ...(headers ? { headers } : {}),
      ...(tlsAgent && direct ? { agent: tlsAgent } : {})
    },
    env
  )
}
