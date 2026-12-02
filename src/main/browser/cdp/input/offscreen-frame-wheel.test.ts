import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendOffscreenPagePointerInput } from './offscreen-frame-pointer-route'
import { frameWheelScrollExpression } from './cross-site-frame-wheel'

// A wheel over a cross-site frame on an offscreen page scrolls that frame, once, in its own session.

type Sent = { method: string; params: Record<string, unknown>; sessionId?: string }

/** A page whose point (100, 200) is over a cross-site iframe at (10, 50) in the viewport, or over nothing. */
function fakeBrowser(overFrame: boolean) {
  const sent: Sent[] = []
  const send = async (
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown> => {
    sent.push({ method, params, sessionId })
    switch (method) {
      case 'Target.getTargets':
        return { targetInfos: [{ targetId: 'oopif', type: 'iframe', parentFrameId: 'main' }] }
      case 'Target.attachToTarget':
        return { sessionId: 'frame-session' }
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main' } } }
      case 'Page.getLayoutMetrics':
        return { cssVisualViewport: { pageX: 0, pageY: 0 } }
      case 'DOM.getNodeForLocation':
        return { backendNodeId: sessionId ? 2 : 1 }
      case 'DOM.describeNode':
        return {
          node: sessionId
            ? { nodeName: 'DIV' }
            : overFrame
              ? { nodeName: 'IFRAME', frameId: 'oopif' }
              : { nodeName: 'DIV' }
        }
      case 'DOM.getBoxModel': {
        const quad = [10, 50, 410, 50, 410, 450, 10, 450]
        return { model: { content: quad, border: quad, width: 400, height: 400 } }
      }
      default:
        return {}
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route reads only `id` and keys WeakMaps by the guest.
  const guest = { id: 9001 } as unknown as WebContents
  return { sent, send, guest }
}

const wheel = { type: 'mouseWheel', x: 100, y: 200, deltaX: 5, deltaY: 600, buttons: 0 }

describe('offscreen wheel over a cross-site frame', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('scrolls inside the frame session at the frame-local point and sends no native wheel', async () => {
    const { sent, send, guest } = fakeBrowser(true)
    await sendOffscreenPagePointerInput(guest, send, wheel)
    const evaluated = sent.filter((s) => s.method === 'Runtime.evaluate')
    expect(evaluated).toHaveLength(1)
    expect(evaluated[0].sessionId).toBe('frame-session')
    expect(evaluated[0].params.expression).toBe(
      frameWheelScrollExpression({ x: 90, y: 150 }, 5, 600)
    )
    expect(sent.some((s) => s.method === 'Input.dispatchMouseEvent' && s.params.type === 'mouseWheel')).toBe(
      false
    )
  })

  it('leaves a wheel that is not over a cross-site frame as the page-level event', async () => {
    const { sent, send, guest } = fakeBrowser(false)
    await sendOffscreenPagePointerInput(guest, send, wheel)
    expect(sent.some((s) => s.method === 'Runtime.evaluate')).toBe(false)
    expect(sent.filter((s) => s.method === 'Input.dispatchMouseEvent')).toEqual([
      { method: 'Input.dispatchMouseEvent', params: wheel, sessionId: undefined }
    ])
  })

  it('embeds the point and deltas as data', () => {
    const expression = frameWheelScrollExpression({ x: 1.5, y: 2 }, -3, 4)
    expect(expression).toContain('{"x":1.5,"y":2,"dx":-3,"dy":4}')
  })
})
