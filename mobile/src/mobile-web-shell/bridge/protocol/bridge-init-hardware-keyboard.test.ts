import { describe, expect, it, vi } from 'vitest'
import { createBridgeHostRoute } from '../../host-bridge/bridge-host-route'
import { createBridgeClientShellSession } from '../client-state/bridge-client-shell-session'
import { readShellSession } from '../client-state/bridge-client-session'
import { readBridgeHostMessage, type BridgeHostMessage } from './bridge-envelope'
import { createBridgeInitFrame } from './bridge-init-frame'

// The shell's hardware-keyboard reading rides `init` like the keyboard inset: absent from a shell
// that cannot see the keyboard, which leaves the page to read its own keydowns.

type InitMessage = Extract<BridgeHostMessage, { type: 'init' }>

function initFrame(hardwareKeyboard?: boolean | null): InitMessage {
  return createBridgeInitFrame({
    sessionId: 'session-1',
    buildId: 'build-1',
    connection: {
      state: 'connected',
      reconnectAttempt: 0,
      lastConnectedAt: null,
      lastInboundAt: null,
      generation: null
    },
    route: { pathname: '/h/host-1/session/worktree-1' },
    pageRoutes: [],
    granted: [],
    host: { id: 'host-1', name: 'Desktop', endpoint: 'wss://desktop.invalid', lastConnected: 0 },
    storage: {},
    ...(hardwareKeyboard === undefined ? {} : { hardwareKeyboard })
  })
}

function readInit(frame: InitMessage | Record<string, unknown>): InitMessage {
  const read = readBridgeHostMessage(JSON.stringify(frame))
  if (!read.ok || read.message.type !== 'init') {
    throw new Error(`init refused: ${read.ok ? read.message.type : read.refusal}`)
  }
  return read.message
}

describe('hardware keyboard in init', () => {
  it('carries a reading the shell has and omits one it does not', () => {
    expect(initFrame(true).hardwareKeyboard).toBe(true)
    expect(initFrame(false).hardwareKeyboard).toBe(false)
    expect('hardwareKeyboard' in initFrame(null)).toBe(false)
    expect('hardwareKeyboard' in initFrame()).toBe(false)
  })

  it('reads absent and unreadable values as a shell that cannot tell', () => {
    expect(readShellSession(readInit(initFrame(true))).hardwareKeyboard).toBe(true)
    expect(readShellSession(readInit(initFrame())).hardwareKeyboard).toBeNull()
    const future = { ...initFrame(), hardwareKeyboard: 'maybe' }
    expect(readShellSession(readInit(future)).hardwareKeyboard).toBeNull()
  })

  it('tells page listeners when a later init moves the reading', () => {
    const session = createBridgeClientShellSession({ onReplaced: () => {}, prime: () => {} })
    const listener = vi.fn()
    session.onHardwareKeyboardUpdate(listener)
    session.accept(readInit(initFrame(false)))
    session.accept(readInit(initFrame(false)))
    expect(listener).not.toHaveBeenCalled()
    session.accept(readInit(initFrame(true)))
    session.accept(readInit(initFrame()))
    expect(listener.mock.calls).toEqual([[true], [null]])
    expect(session.current()?.hardwareKeyboard).toBeNull()
  })

  it('re-sends init from the shell only when the reading moves and the page can take it', () => {
    const sendInit = vi.fn()
    const route = createBridgeHostRoute({
      opened: { pathname: '/h/host-1/session/worktree-1' },
      refused: false,
      sendInit,
      onRefused: () => {}
    })
    expect(route.shown().hardwareKeyboard).toBeNull()
    route.publishHardwareKeyboard(true, false)
    expect(sendInit).not.toHaveBeenCalled()
    expect(route.shown().hardwareKeyboard).toBe(true)
    route.publishHardwareKeyboard(true, true)
    expect(sendInit).not.toHaveBeenCalled()
    route.publishHardwareKeyboard(false, true)
    expect(sendInit).toHaveBeenCalledTimes(1)
  })
})
