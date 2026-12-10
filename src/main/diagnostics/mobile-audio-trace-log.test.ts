import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMobileAudioTraceLog } from './mobile-audio-trace-log'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'audio-trace-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const line = (n: number, t = `step ${n}`) => ({ ms: 1_700_000_000_000 + n, n, t })

describe('createMobileAudioTraceLog', () => {
  it('appends one NDJSON object per line with the phone identity', async () => {
    const file = join(dir, 'trace.ndjson')
    const log = createMobileAudioTraceLog({ filePath: file, now: () => 42 })
    await expect(
      log.append({ boot: 'b1', device: 'Alex-iPhone', build: '1021', lines: [line(1), line(2)] })
    ).resolves.toEqual({ appended: 2 })
    const rows = (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      recv: 42,
      boot: 'b1',
      dev: 'Alex-iPhone',
      build: '1021',
      n: 1,
      t: 'step 1',
      at: '2023-11-14T22:13:20.001Z'
    })
  })

  it('drops lines it already holds so a resend never duplicates', async () => {
    const file = join(dir, 'trace.ndjson')
    const log = createMobileAudioTraceLog({ filePath: file })
    await log.append({ boot: 'b1', lines: [line(1), line(2)] })
    await expect(log.append({ boot: 'b1', lines: [line(2), line(3)] })).resolves.toEqual({
      appended: 1
    })
    await expect(log.append({ boot: 'b1', lines: [line(1)] })).resolves.toEqual({ appended: 0 })
    expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(3)
    // A new app launch restarts its step numbers.
    await expect(log.append({ boot: 'b2', lines: [line(1)] })).resolves.toEqual({ appended: 1 })
  })

  it('rotates to <file>.1 when the size cap would be passed', async () => {
    const file = join(dir, 'trace.ndjson')
    const log = createMobileAudioTraceLog({ filePath: file, maxBytes: 600 })
    for (let n = 1; n <= 12; n += 1) {
      await log.append({ boot: 'b1', lines: [line(n, 'x'.repeat(60))] })
    }
    expect((await stat(file)).size).toBeLessThanOrEqual(600)
    expect((await stat(`${file}.1`)).size).toBeGreaterThan(0)
    const latest = (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    expect(latest.at(-1).n).toBe(12)
  })

  it('keeps concurrent appends in order', async () => {
    const file = join(dir, 'trace.ndjson')
    const log = createMobileAudioTraceLog({ filePath: file })
    await Promise.all([1, 2, 3, 4].map((n) => log.append({ boot: 'b1', lines: [line(n)] })))
    const steps = (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row).n)
    expect(steps).toEqual([1, 2, 3, 4])
  })
})
