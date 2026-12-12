import { describe, expect, it, vi } from 'vitest'
import { sendAudioTraceBatch } from './audio-trace-rpc'

const batch = { boot: 'abc', lines: [{ ms: 5, n: 1, t: 'x'.repeat(700) }] }

describe('sendAudioTraceBatch', () => {
  it('sends boot, phone identity and clipped lines to diagnostics.appendMobileAudioTrace', async () => {
    const client = {
      sendRequest: vi.fn(async () => ({
        id: 'x',
        ok: true as const,
        result: { appended: 1 },
        _meta: { runtimeId: 'r' }
      }))
    }
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
      sendAudioTraceBatch(client as never, batch, { device: 'Alex-iPhone', build: '1021' })
    ).resolves.toBe('ok')
    expect(client.sendRequest).toHaveBeenCalledWith(
      'diagnostics.appendMobileAudioTrace',
      {
        boot: 'abc',
        device: 'Alex-iPhone',
        build: '1021',
        lines: [{ ms: 5, n: 1, t: 'x'.repeat(600) }]
      },
      expect.objectContaining({ failWhenDisconnected: true })
    )
  })

  it('reports a refusing (older) desktop as unsupported instead of failing', async () => {
    const client = {
      sendRequest: vi.fn(async () => ({
        id: 'x',
        ok: false as const,
        error: { code: 'method_not_found', message: 'unknown method' },
        _meta: { runtimeId: 'r' }
      }))
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    await expect(sendAudioTraceBatch(client as never, batch, {})).resolves.toBe('unsupported')
  })

  it('lets a transport failure reject so the flusher retries', async () => {
    const client = {
      sendRequest: vi.fn(async () => {
        throw new Error('socket closed')
      })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    await expect(sendAudioTraceBatch(client as never, batch, {})).rejects.toThrow('socket closed')
  })
})
