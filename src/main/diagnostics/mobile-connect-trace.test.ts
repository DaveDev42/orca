import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../shared/file-write/windows-transient-lock-removal'
import { connectTraceLine } from '../../shared/remote-runtime/diagnostics/mobile-connect-trace-line'
import { createMobileAudioTraceLog } from './mobile-audio-trace-log'
import {
  appendPhoneConnectTrace,
  MOBILE_CONNECT_TRACE_FILENAME,
  sanitizeConnectTraceParams
} from './mobile-connect-trace'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-connect-trace-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

const attempt = {
  e: 'connect',
  trig: 'foreground',
  path: 'relay',
  relay: 'grace',
  reused: 0,
  last: 'frame',
  open: 2612.4,
  e2ee: 2890,
  rpc: 2950,
  paint: 4100,
  frame: 4380
}

describe('mobile connect trace line', () => {
  it('keeps enums, flags and offsets', () => {
    expect(JSON.parse(connectTraceLine(attempt) ?? 'null')).toEqual({ ...attempt, open: 2612 })
  })

  it('drops anything that is not part of the record', () => {
    const line = connectTraceLine({
      ...attempt,
      endpoint: 'ws://192.168.0.10:6768',
      relayHost: 'cell-1.example',
      token: 'secret',
      fail: 'not-a-reason',
      paint: -1,
      frame: Number.POSITIVE_INFINITY
    })
    expect(line).not.toContain('192.168')
    expect(line).not.toContain('example')
    expect(line).not.toContain('secret')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test reads back a JSON row it just wrote.
    const parsed = JSON.parse(line ?? 'null') as Record<string, unknown>
    expect(Object.keys(parsed).sort()).toEqual(
      ['e', 'e2ee', 'last', 'open', 'path', 'relay', 'reused', 'rpc', 'trig'].sort()
    )
  })

  it('refuses a record with an unknown trigger, path or phase', () => {
    expect(connectTraceLine({ ...attempt, trig: 'boot' })).toBeNull()
    expect(connectTraceLine({ ...attempt, path: 'iroh' })).toBeNull()
    expect(connectTraceLine({ ...attempt, last: 'done' })).toBeNull()
    expect(connectTraceLine({ ...attempt, reused: true })).toBeNull()
    expect(connectTraceLine('connect')).toBeNull()
  })

  it('keeps the probe, race and background stamps, and drops unknown outcomes', () => {
    const raced = {
      ...attempt,
      bg: 1,
      probe: 12.6,
      probeEnd: 4012,
      probeOut: 'dead',
      race: 0,
      raceOut: 'fresh'
    }
    expect(JSON.parse(connectTraceLine(raced) ?? 'null')).toEqual({
      ...raced,
      open: 2612,
      probe: 13
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test reads back a JSON row it just wrote.
    const odd = JSON.parse(
      connectTraceLine({ ...attempt, bg: 2, probeOut: 'maybe', raceOut: 'tie', race: -5 }) ?? 'null'
    ) as Record<string, unknown>
    expect(odd).not.toHaveProperty('bg')
    expect(odd).not.toHaveProperty('probeOut')
    expect(odd).not.toHaveProperty('raceOut')
    expect(odd).not.toHaveProperty('race')
  })

  it('keeps a failure reason for an attempt that never connected', () => {
    const failed = { ...attempt, path: 'none', last: 'open', fail: 'handshake-timeout' }
    expect(JSON.parse(connectTraceLine(failed) ?? 'null')).toMatchObject({
      fail: 'handshake-timeout'
    })
  })
})

describe('mobile connect trace writer', () => {
  it('writes only re-checked lines with the phone label and build', async () => {
    const filePath = join(dir, MOBILE_CONNECT_TRACE_FILENAME)
    const log = createMobileAudioTraceLog({ filePath, now: () => 1_000 })
    const result = await appendPhoneConnectTrace(
      {
        boot: 'ct-1',
        device: 'Alex-iPhone15Pro',
        build: '1040',
        lines: [
          { ms: 10, n: 1, t: JSON.stringify(attempt) },
          { ms: 11, n: 2, t: 'free text from somewhere' },
          { ms: 12, n: 3, t: JSON.stringify({ e: 'connect', trig: 'manual' }) }
        ]
      },
      log
    )
    expect(result).toEqual({ appended: 1 })
    const rows = readFileSync(filePath, 'utf8').trim().split('\n')
    expect(rows).toHaveLength(1)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test reads back a JSON row it just wrote.
    const row = JSON.parse(rows[0] ?? '{}') as Record<string, unknown>
    expect(row).toMatchObject({ boot: 'ct-1', dev: 'Alex-iPhone15Pro', build: '1040', n: 1 })
    expect(JSON.parse(String(row.t))).toMatchObject({ trig: 'foreground', frame: 4380 })
  })

  it('appends nothing when no line survives', async () => {
    expect(
      sanitizeConnectTraceParams({ boot: 'ct-1', lines: [{ ms: 1, n: 1, t: '{}' }] })
    ).toBeNull()
  })

  it('rotates at the size cap like the other phone traces', async () => {
    const filePath = join(dir, MOBILE_CONNECT_TRACE_FILENAME)
    const log = createMobileAudioTraceLog({ filePath, maxBytes: 300 })
    for (let n = 1; n <= 4; n += 1) {
      await appendPhoneConnectTrace(
        { boot: 'ct-1', lines: [{ ms: n, n, t: JSON.stringify(attempt) }] },
        log
      )
    }
    expect(readFileSync(`${filePath}.1`, 'utf8').length).toBeGreaterThan(0)
    expect(readFileSync(filePath, 'utf8').trim().split('\n').length).toBeLessThan(4)
  })
})
