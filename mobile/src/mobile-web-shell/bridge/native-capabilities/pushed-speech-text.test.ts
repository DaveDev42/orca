import { describe, expect, it, vi } from 'vitest'
import { readBridgeHostMessage } from '../protocol/bridge-envelope'
import { createBridgeInboundFrameReader } from '../client-state/bridge-client-inbound-frames'
import { BRIDGE_PROTOCOL_VERSION } from '../protocol/bridge-frame-fields'
import { subscribePushedSpeechText, deliverPushedSpeechText } from './pushed-speech-text'

const frame = {
  v: BRIDGE_PROTOCOL_VERSION,
  type: 'speechText',
  revision: 4,
  committed: '안녕',
  tentative: '하세요',
  failure: null
}

describe('speechText frame', () => {
  it('parses as a shell frame and refuses extra keys or a bad failure code', () => {
    expect(readBridgeHostMessage(JSON.stringify(frame)).ok).toBe(true)
    expect(readBridgeHostMessage(JSON.stringify({ ...frame, failure: 'exploded' })).ok).toBe(false)
  })

  it('reaches the page listeners through the inbound reader', () => {
    const accepted = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the speech port is exercised
    const read = createBridgeInboundFrameReader({
      acceptSpeechText: accepted,
      report: vi.fn()
    } as never)
    read(JSON.stringify(frame))
    expect(accepted).toHaveBeenCalledWith({
      revision: 4,
      committed: '안녕',
      tentative: '하세요',
      failure: null
    })
  })

  it('delivers to every subscriber until it unsubscribes', () => {
    const seen = vi.fn()
    const stop = subscribePushedSpeechText(seen)
    deliverPushedSpeechText({ revision: 1, committed: '', tentative: 'a', failure: null })
    stop()
    deliverPushedSpeechText({ revision: 2, committed: '', tentative: 'b', failure: null })
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
