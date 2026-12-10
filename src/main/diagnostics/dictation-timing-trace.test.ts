import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMobileAudioTraceLog } from './mobile-audio-trace-log'
import { appendPhoneDictationTrace } from './dictation-timing-trace'

let dir: string | undefined

afterEach(async () => {
  if (dir) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('appendPhoneDictationTrace', () => {
  it('writes only schema fields of the lines a phone sends, and drops lines that are not timing events', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dictation-trace-'))
    const filePath = join(dir, 'mobile-dictation-trace.ndjson')
    const log = createMobileAudioTraceLog({ filePath, now: () => 5 })
    const result = await appendPhoneDictationTrace(
      {
        boot: 'dt-1',
        lines: [
          { ms: 1, n: 1, t: JSON.stringify({ e: 'start', u: 'md-1', route: 'phone' }) },
          {
            ms: 2,
            n: 2,
            t: JSON.stringify({ e: 'text-received', u: 'md-1', len: 9, text: 'secret words' })
          },
          { ms: 3, n: 3, t: JSON.stringify({ e: 'transcript', t: 'secret words' }) },
          { ms: 4, n: 4, t: 'secret words' }
        ]
      },
      log
    )
    expect(result).toEqual({ appended: 2 })
    const written = await readFile(filePath, 'utf8')
    expect(written).not.toContain('secret')
    expect(
      written
        .trim()
        .split('\n')
        .map((line) => JSON.parse(JSON.parse(line).t))
    ).toEqual([
      { e: 'start', u: 'md-1', route: 'phone' },
      { e: 'text-received', u: 'md-1', len: 9 }
    ])
  })
})
