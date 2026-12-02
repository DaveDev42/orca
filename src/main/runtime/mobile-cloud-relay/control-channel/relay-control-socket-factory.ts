import type WebSocket from 'ws'
import { createProxyAwareWebSocket } from '../../../network/env-proxy-transport'
import { RELAY_HOST_CAPABILITY_HEADERS } from './relay-control-protocol'

export function createRelayControlSocket(url: string, relayJwt: string): WebSocket {
  return createProxyAwareWebSocket(url, {
    headers: { authorization: `Bearer ${relayJwt}`, ...RELAY_HOST_CAPABILITY_HEADERS },
    perMessageDeflate: false,
    maxPayload: 64 * 1024
  })
}
