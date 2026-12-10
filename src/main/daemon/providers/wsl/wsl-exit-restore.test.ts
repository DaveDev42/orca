import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadRunningWslDistros } from './daemon-wsl-bridge-exit'
import { classifyWithRebootCheck } from './wsl-exit-restore'
import { WslBridgeBootIdentity } from './daemon-wsl-bridge-boot-identity'
import {
  noteWslDistroMayHaveStopped,
  type WslRunningDistrosRead
} from '../../../wsl/discovery/wsl-background-distro-gate'

// The gate's stop notes are module-wide: each test exits its own distro.
let distroId = 0
let distro = ''
const running = (): WslRunningDistrosRead => ({ status: 'confirmed', distros: [distro] })
const STOPPED: WslRunningDistrosRead = { status: 'confirmed', distros: [] }
const UNAVAILABLE: WslRunningDistrosRead = { status: 'unavailable' }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
  distro = `RestoreBridge${++distroId}`
})

afterEach(() => {
  vi.useRealTimers()
})

/** A bridge pane spawned on boot `boot-a` exits; the distro then reports `nextBootId`. */
async function exitedPane(nextBootId: string) {
  let bootId = 'boot-a'
  const readBootId = vi.fn(async () => bootId)
  const identity = new WslBridgeBootIdentity({
    isRunning: async () => true,
    readBootId,
    noteMayHaveStopped: noteWslDistroMayHaveStopped
  })
  identity.noteSpawn('session-1', distro, 'incarnation-1')
  await vi.waitFor(() => expect(readBootId).toHaveBeenCalledTimes(1))
  bootId = nextBootId
  readBootId.mockClear()
  identity.noteExit(distro)
  return { identity, readBootId, exitAt: performance.now() }
}

function classify(
  pane: Awaited<ReturnType<typeof exitedPane>>,
  readRunning: ReadRunningWslDistros
): { verdict: () => string | undefined } {
  let verdict: string | undefined
  void classifyWithRebootCheck(
    distro,
    pane.exitAt,
    readRunning,
    () => pane.identity.rebootedSinceSpawn('session-1', distro),
    // No user act woke the distro: the terminal host or another app revived it.
    () => false
  ).then((answer) => (verdict = answer))
  return { verdict: () => verdict }
}

describe('classifyWithRebootCheck (fork agent restore)', () => {
  it('keeps the tab when something other than the user booted the distro again', async () => {
    const pane = await exitedPane('boot-b')
    const { verdict } = classify(pane, async () => running())

    await vi.advanceTimersByTimeAsync(15_000)

    expect(verdict()).toBe('rebooted')
    expect(pane.readBootId).toHaveBeenCalledTimes(1)
  })

  it('closes an ordinary shell exit: the distro still runs on the same boot', async () => {
    const pane = await exitedPane('boot-a')
    const { verdict } = classify(pane, async () => running())

    await vi.advanceTimersByTimeAsync(15_000)

    expect(verdict()).toBe('running')
  })

  it('asks again while wsl.exe stays unanswered through a shutdown, then sees the reboot', async () => {
    const pane = await exitedPane('boot-b')
    let answering = false
    const readRunning = vi.fn<ReadRunningWslDistros>(async () =>
      answering ? running() : UNAVAILABLE
    )
    const { verdict } = classify(pane, readRunning)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(verdict()).toBeUndefined()
    expect(pane.readBootId).not.toHaveBeenCalled()

    answering = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(verdict()).toBe('rebooted')
  })

  it('finds the distro lost once wsl.exe answers again without it', async () => {
    const pane = await exitedPane('boot-b')
    let answer: WslRunningDistrosRead = UNAVAILABLE
    const { verdict } = classify(pane, async () => answer)

    await vi.advanceTimersByTimeAsync(15_000)
    answer = STOPPED
    await vi.advanceTimersByTimeAsync(20_000)

    expect(verdict()).toBe('lost')
    expect(pane.readBootId).not.toHaveBeenCalled()
  })

  it('gives up as an ordinary exit when wsl.exe never answers within a minute', async () => {
    const pane = await exitedPane('boot-b')
    const { verdict } = classify(pane, async () => UNAVAILABLE)

    await vi.advanceTimersByTimeAsync(50_000)
    expect(verdict()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(verdict()).toBe('unavailable')
    expect(pane.readBootId).not.toHaveBeenCalled()
  })
})
