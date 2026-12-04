import type { BridgeHost } from '../host-bridge/bridge-host-contract'

export type MountedBridgeHost = { sessionId: string; host: BridgeHost }

/** The host serving this session's document now, or null: frames for an older session must not reach a newer one. */
export function mountedHost(
  ref: { readonly current: MountedBridgeHost | null },
  sessionId: string | null
): BridgeHost | null {
  const mounted = ref.current
  return mounted !== null && mounted.sessionId === sessionId ? mounted.host : null
}
