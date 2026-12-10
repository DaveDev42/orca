import { describe, expect, it, vi } from 'vitest'
import {
  AUDIO_TRACE_MAX_CONSECUTIVE_FAILURES,
  createAudioTraceFlusher,
  formatAudioTrace,
  type AudioTraceBatch,
  type AudioTraceRead,
  type AudioTraceSendResult
} from './audio-trace-flusher'

// A fake native ring: lines 1..lastStep, of which the oldest `dropBelow` steps are gone.
function setup(
  options: { batchLines?: number; sendResult?: () => Promise<AudioTraceSendResult> } = {}
) {
  let boot = 'boot-a'
  let lastStep = 0
  let dropBelow = 0
  const ring = () => {
    const lines = []
    for (let step = Math.max(1, dropBelow + 1); step <= lastStep; step += 1) {
      lines.push({ ms: 1000 + step, step, text: `line ${step}` })
    }
    return lines
  }
  const timers = new Map<number, { run: () => void; ms: number }>()
  let nextTimer = 1
  let clock = 0
  const sent: { sink: string; batch: AudioTraceBatch }[] = []
  const read = vi.fn((afterStep: number, limit: number): AudioTraceRead | null => {
    const fresh = ring().filter((line) => line.step > afterStep)
    const first = fresh[0]
    return {
      boot,
      lastStep,
      dropped: first ? Math.max(0, first.step - afterStep - 1) : 0,
      lines: limit > 0 ? fresh.slice(0, limit) : fresh
    }
  })
  const mark = vi.fn()
  const send = vi.fn(async (sink: string, batch: AudioTraceBatch) => {
    const result = (await options.sendResult?.()) ?? 'ok'
    if (result === 'ok') {
      sent.push({ sink, batch })
    }
    return result
  })
  const flusher = createAudioTraceFlusher<string>({
    read,
    mark,
    send,
    setTimer: (run, ms) => {
      const id = nextTimer++
      timers.set(id, { run, ms })
      return id
    },
    clearTimer: (timer) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fake clock only hands out numeric ids
      timers.delete(timer as number)
    },
    now: () => clock,
    batchLines: options.batchLines,
    retryMs: 10_000
  })
  const fire = async () => {
    for (const [id, timer] of Array.from(timers)) {
      timers.delete(id)
      timer.run()
    }
    // Let the flush promise chain settle.
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return {
    flusher,
    read,
    mark,
    send,
    sent,
    timers,
    fire,
    log: (count: number) => {
      lastStep += count
    },
    drop: (below: number) => {
      dropBelow = below
    },
    newBoot: () => {
      boot = 'boot-b'
      lastStep = 0
      dropBelow = 0
    },
    advance: (ms: number) => {
      clock += ms
    }
  }
}

describe('createAudioTraceFlusher', () => {
  it('sends the new lines to an attached host and only the new ones next time', async () => {
    const t = setup()
    t.log(3)
    t.flusher.attach('desktop', 'desktop-client')
    await t.fire()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]?.batch).toEqual({
      boot: 'boot-a',
      lines: [
        { ms: 1001, n: 1, t: 'line 1' },
        { ms: 1002, n: 2, t: 'line 2' },
        { ms: 1003, n: 3, t: 'line 3' }
      ]
    })
    expect(t.mark).toHaveBeenCalledWith('connect')
    t.log(2)
    t.flusher.request('dictation-stop', 1500)
    await t.fire()
    expect(t.sent[1]?.batch.lines.map((line) => line.n)).toEqual([4, 5])
    // Nothing new: no empty request.
    t.flusher.request('released', 2500)
    await t.fire()
    expect(t.sent).toHaveLength(2)
  })

  it('holds lines written while offline and sends them on the next connect', async () => {
    const t = setup()
    t.log(2)
    const detach = t.flusher.attach('desktop', 'c1')
    await t.fire()
    detach()
    t.log(4)
    t.flusher.request('dictation-stop', 1500)
    await t.fire()
    expect(t.sent).toHaveLength(1)
    t.flusher.attach('desktop', 'c2')
    await t.fire()
    expect(t.sent[1]).toMatchObject({ sink: 'c2' })
    expect(t.sent[1]?.batch.lines.map((line) => line.n)).toEqual([3, 4, 5, 6])
  })

  it('says so in the file when the ring dropped lines before they were sent', async () => {
    const t = setup()
    t.log(10)
    t.drop(6)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    const lines = t.sent[0]?.batch.lines ?? []
    expect(lines[0]).toMatchObject({ n: 6 })
    expect(lines[0]?.t).toContain('6 earlier lines were dropped')
    expect(lines.slice(1).map((line) => line.n)).toEqual([7, 8, 9, 10])
  })

  it('starts over at step 1 when the app relaunches', async () => {
    const t = setup()
    t.log(3)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    t.newBoot()
    t.log(2)
    t.flusher.request('dictation-stop', 1500)
    await t.fire()
    expect(t.sent[1]?.batch).toMatchObject({ boot: 'boot-b' })
    expect(t.sent[1]?.batch.lines.map((line) => line.n)).toEqual([1, 2])
  })

  it('splits a backlog into batches', async () => {
    const t = setup({ batchLines: 2 })
    t.log(5)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    expect(t.sent.map((entry) => entry.batch.lines.map((line) => line.n))).toEqual([
      [1, 2],
      [3, 4],
      [5]
    ])
  })

  it('stops sending to a host that refuses the method until it reconnects', async () => {
    let result: AudioTraceSendResult = 'unsupported'
    const t = setup({ sendResult: async () => result })
    t.log(2)
    const detach = t.flusher.attach('desktop', 'c1')
    await t.fire()
    expect(t.send).toHaveBeenCalledTimes(1)
    t.log(2)
    t.flusher.request('dictation-stop', 1500)
    await t.fire()
    expect(t.send).toHaveBeenCalledTimes(1)
    detach()
    result = 'ok'
    t.flusher.attach('desktop', 'c2')
    await t.fire()
    expect(t.sent[0]?.batch.lines.map((line) => line.n)).toEqual([1, 2, 3, 4])
  })

  it('retries a transport failure without losing lines, then gives up for now', async () => {
    let fail = true
    const t = setup({
      sendResult: async () => {
        if (fail) {
          throw new Error('offline')
        }
        return 'ok'
      }
    })
    t.log(2)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    expect(t.send).toHaveBeenCalledTimes(1)
    expect([...t.timers.values()].map((timer) => timer.ms)).toEqual([10_000])
    fail = false
    await t.fire()
    expect(t.sent[0]?.batch.lines.map((line) => line.n)).toEqual([1, 2])

    const giveUp = setup({
      sendResult: async () => {
        throw new Error('offline')
      }
    })
    giveUp.log(1)
    giveUp.flusher.attach('desktop', 'c')
    for (let attempt = 0; attempt < AUDIO_TRACE_MAX_CONSECUTIVE_FAILURES + 2; attempt += 1) {
      await giveUp.fire()
    }
    expect(giveUp.send).toHaveBeenCalledTimes(AUDIO_TRACE_MAX_CONSECUTIVE_FAILURES)
    expect(giveUp.timers.size).toBe(0)
  })

  it('keeps an earlier pending flush instead of pushing it out', async () => {
    const t = setup()
    t.log(1)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    t.flusher.request('dictation-stop', 1500)
    t.flusher.request('released', 2500)
    expect([...t.timers.values()].map((timer) => timer.ms)).toEqual([1500])
  })

  it('keeps independent cursors per host', async () => {
    const t = setup()
    t.log(2)
    t.flusher.attach('a', 'client-a')
    await t.fire()
    t.log(1)
    t.flusher.attach('b', 'client-b')
    await t.fire()
    const forB = t.sent.find((entry) => entry.sink === 'client-b')
    expect(forB?.batch.lines.map((line) => line.n)).toEqual([1, 2, 3])
    const forA = t.sent.filter((entry) => entry.sink === 'client-a')
    expect(forA.at(-1)?.batch.lines.map((line) => line.n)).toEqual([3])
  })

  it('does nothing without a native trace', async () => {
    const t = setup()
    t.read.mockReturnValue(null)
    t.flusher.attach('desktop', 'c')
    await t.fire()
    expect(t.send).not.toHaveBeenCalled()
  })
})

describe('formatAudioTrace', () => {
  it('prints ISO time, step and text under a header', () => {
    const text = formatAudioTrace(
      { boot: 'abc', lastStep: 2, dropped: 3, lines: [{ ms: 0, step: 2, text: 'route change' }] },
      'Orca audio trace'
    )
    expect(text.split('\n')).toEqual([
      'Orca audio trace',
      'boot=abc lines=1',
      '(3 earlier lines were dropped)',
      '1970-01-01T00:00:00.000Z #2 route change'
    ])
  })
})
