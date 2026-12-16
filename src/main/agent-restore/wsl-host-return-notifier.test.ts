import { describe, expect, it, vi } from 'vitest'
import { WslHostReturnNotifier } from './wsl-host-return-notifier'

const SIX_HOURS = 6 * 60 * 60 * 1000

// Timers run only when the test says so, so each poll is one explicit step.
function harness(running: (distro: string) => Promise<boolean>) {
  let clock = 0
  const timers: { callback: () => void; at: number }[] = []
  const broadcast = vi.fn<(distro: string) => void>()
  const notifier = new WslHostReturnNotifier({
    isRunning: vi.fn(running),
    broadcast,
    setTimer: (callback, ms) => timers.push({ callback, at: clock + ms }),
    now: () => clock
  })
  const step = async (): Promise<boolean> => {
    const next = timers.shift()
    if (!next) {
      return false
    }
    clock = next.at
    next.callback()
    // Let the poll's isRunning chain settle before the next step.
    await new Promise((resolve) => setImmediate(resolve))
    return true
  }
  return { notifier, broadcast, timers, step }
}

describe('WslHostReturnNotifier', () => {
  it('tells renderers once the lost distro runs again', async () => {
    let up = false
    const h = harness(async () => up)
    h.notifier.noteHostLoss('Ubuntu')
    await h.step()
    await h.step()
    expect(h.broadcast).not.toHaveBeenCalled()
    up = true
    await h.step()
    expect(h.broadcast).toHaveBeenCalledTimes(1)
    expect(h.broadcast).toHaveBeenCalledWith('Ubuntu')
    expect(h.timers).toHaveLength(0)
  })

  it('watches a distro once however many of its panes were lost', async () => {
    const h = harness(async () => true)
    h.notifier.noteHostLoss('Ubuntu')
    h.notifier.noteHostLoss('ubuntu ')
    h.notifier.noteHostLoss('Ubuntu')
    expect(h.timers).toHaveLength(1)
    await h.step()
    expect(h.broadcast).toHaveBeenCalledTimes(1)
    // A later loss of the same distro starts a new watch.
    h.notifier.noteHostLoss('Ubuntu')
    await h.step()
    expect(h.broadcast).toHaveBeenCalledTimes(2)
  })

  it('keeps polling through a failed check and gives up after six hours', async () => {
    const h = harness(async () => {
      throw new Error('wsl.exe failed')
    })
    h.notifier.noteHostLoss('Ubuntu')
    let polls = 0
    while (await h.step()) {
      polls += 1
    }
    expect(h.broadcast).not.toHaveBeenCalled()
    expect(polls).toBe(SIX_HOURS / 15_000 + 1)
    // Gave up, so a new loss is watched again.
    h.notifier.noteHostLoss('Ubuntu')
    expect(h.timers).toHaveLength(1)
  })

  it('ignores a blank distro name', () => {
    const h = harness(async () => true)
    h.notifier.noteHostLoss('  ')
    expect(h.timers).toHaveLength(0)
  })
})
