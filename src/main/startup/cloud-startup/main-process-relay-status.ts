import type { MobileRelayStatusDetail } from '../../../shared/remote-runtime/relay/mobile-relay-status'
import { mainProcessState as state } from '../main-process-state'
import { sendToAllFullWindows } from '../../window/app-window-routing'

export function getDesktopRelayStatus(): MobileRelayStatusDetail {
  return { ...state.core.desktopRelayStatus }
}

export function publishDesktopRelayStatus(
  status: MobileRelayStatusDetail['status'],
  cellUrl?: string,
  clockOffsetMs?: number,
  waitsForSignIn?: boolean
): void {
  state.core.desktopRelayStatus = {
    status,
    ...(cellUrl === undefined ? {} : { cellUrl }),
    ...(clockOffsetMs === undefined ? {} : { clockOffsetMs }),
    ...(waitsForSignIn ? { waitsForSignIn: true as const } : {})
  }
  sendToAllFullWindows('mobile:relayStatusChanged', getDesktopRelayStatus())
}
