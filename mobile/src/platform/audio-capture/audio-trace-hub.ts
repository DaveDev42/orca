import { currentMobileDeviceIdentity } from '../../pairing/mobile-device-identity'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import {
  createAudioTraceFlusher,
  formatAudioTrace,
  type AudioTraceRead
} from './audio-trace-flusher'
import { sendAudioTraceBatch } from './audio-trace-rpc'

// The one flusher the app shares. Host connections attach here without importing the native audio module (the
// transport layer must stay loadable where there is none); the native audio seam installs its reader and decides
// when a dictation has produced something worth sending.

export type AudioTraceSource = {
  readonly read: (afterStep: number, limit: number) => AudioTraceRead | null
  readonly mark: (label: string) => void
}

let source: AudioTraceSource | null = null

export const audioTraceHub = createAudioTraceFlusher<UnvalidatedRpcRequestPort>({
  read: (afterStep, limit) => source?.read(afterStep, limit) ?? null,
  mark: (label) => source?.mark(label),
  send: (client, batch) => {
    const identity = currentMobileDeviceIdentity()
    return sendAudioTraceBatch(client, batch, {
      device: identity?.deviceName ?? identity?.modelName,
      build: identity?.buildNumber
    })
  },
  setTimer: (run, ms) => setTimeout(run, ms),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the timer handle only ever comes from the setTimer above
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
})

export function installAudioTraceSource(next: AudioTraceSource): void {
  source = next
}

/** The whole ring as text for the clipboard (the "Copy audio trace" fallback); null without a native trace. */
export function copyableAudioTrace(): string | null {
  source?.mark('copy')
  const read = source?.read(0, 0) ?? null
  if (read === null) {
    return null
  }
  const identity = currentMobileDeviceIdentity()
  const header =
    `Orca audio trace ${identity?.appName ?? ''} ${identity?.buildNumber ?? ''} ${identity?.deviceName ?? ''}`
      .replace(/\s+/g, ' ')
      .trim()
  return formatAudioTrace(read, header)
}
