import type { WebContents } from 'electron'
import { expect, it } from 'vitest'
import { registerAgentInputSuspension } from '../input/agent-input-injection'
import { sendGuestCdpCommand } from './guest-cdp-command'

it('delivers CDP pointer commands when a tool-key policy cannot acknowledge, but refuses keyboard input', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command path reads only these members.
  const guest = {
    id: 3,
    isDestroyed: () => false,
    isCrashed: () => false,
    setIgnoreMenuShortcuts: () => {},
    isOffscreen: () => false,
    debugger: { sendCommand: async () => ({ ok: true }) }
  } as unknown as WebContents
  const unavailable = new Error('key policy unavailable')
  const dispose = registerAgentInputSuspension(guest, async () => {
    throw unavailable
  })
  try {
    await expect(
      sendGuestCdpCommand(guest, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 20,
        y: 30
      })
    ).resolves.toEqual({ ok: true })
    await expect(
      sendGuestCdpCommand(guest, 'Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'g'
      })
    ).rejects.toBe(unavailable)
  } finally {
    dispose()
  }
})

it('sends a wheel natively on a visible page that hosts no cross-site frame', async () => {
  const calls: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command path reads only these members.
  const guest = {
    id: 4,
    isDestroyed: () => false,
    isCrashed: () => false,
    setIgnoreMenuShortcuts: () => {},
    isOffscreen: () => false,
    debugger: {
      sendCommand: async (method: string, params?: Record<string, unknown>) => {
        calls.push(
          method === 'Input.dispatchMouseEvent' ? `${method}:${String(params?.type)}` : method
        )
        return method === 'Target.getTargets' ? { targetInfos: [] } : {}
      }
    }
  } as unknown as WebContents
  await sendGuestCdpCommand(guest, 'Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 20,
    y: 30,
    deltaX: 0,
    deltaY: 100
  })
  expect(calls.at(-1)).toBe('Input.dispatchMouseEvent:mouseWheel')
})
