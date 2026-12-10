import { describe, expect, it, vi } from 'vitest'
import {
  speechStartResultSchema,
  speechStatusResultSchema,
  type BridgeSpeechRead,
  type DictationEnginePreference
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import {
  DEFAULT_ON_DEVICE_SPEECH_SWITCHES,
  type OnDeviceSpeechSwitches
} from '../../storage/on-device-speech-switches'
import { mountFixture } from '../../test-support/mount-fixture'
import { createNativeSpeechServer, type NativeSpeechEngine } from './native-speech'

type Handler<T> = (value: T) => void

function fakeEngine(canPrewarm = true) {
  let onText: Handler<Omit<BridgeSpeechRead, 'failure'>> = () => {}
  let onError: Handler<string> = () => {}
  const engine = {
    availability: vi.fn(async () => ({ status: 'ready' as const, locale: 'ko-KR' })),
    start: vi.fn(async () => ({
      started: true as const,
      locale: 'ko-KR',
      prewarm: 'hit',
      hints: 2,
      hintsSupported: true,
      engine: 'speech'
    })),
    prewarm: vi.fn(async () => ({ state: 'ready', ms: 310, hints: 2 })),
    canPrewarm: () => canPrewarm,
    finish: vi.fn(async () => 'done'),
    cancel: vi.fn(),
    readPreference: vi.fn(async (): Promise<DictationEnginePreference> => 'automatic'),
    onText: (handler: Handler<Omit<BridgeSpeechRead, 'failure'>>) => {
      onText = handler
    },
    onError: (handler: Handler<string>) => {
      onError = handler
    }
  } satisfies NativeSpeechEngine
  return {
    engine,
    text: (read: Omit<BridgeSpeechRead, 'failure'>) => onText(read),
    error: (code: string) => onError(code)
  }
}

function serverWith(
  granted: boolean,
  switches: Partial<OnDeviceSpeechSwitches> = {},
  canPrewarm = true
) {
  const fake = fakeEngine(canPrewarm)
  const pushed: BridgeSpeechRead[] = []
  const server = createNativeSpeechServer(fake.engine, {
    sessionGrant: () => granted,
    push: (read) => {
      pushed.push(read)
      return true
    },
    switches: async () => ({ ...DEFAULT_ON_DEVICE_SPEECH_SWITCHES, ...switches })
  })
  return { ...fake, server, pushed }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('native speech server, page without the session extensions', () => {
  it('answers start exactly as before: no info key, no hints, no pushed text', async () => {
    const { server, engine, text, pushed } = serverWith(false, { hints: true })
    const reply = await server.serve({ action: 'start', locale: 'ko' })
    expect(reply).toEqual({ started: true, locale: 'ko-KR', reason: null })
    // An older page parses with the strict schema it shipped, which has no info key.
    expect(speechStartResultSchema.omit({ info: true }).safeParse(reply).success).toBe(true)
    expect(engine.start).toHaveBeenCalledWith({ hints: [], prewarm: true })
    text({ revision: 1, committed: '안녕', tentative: '' })
    expect(pushed).toEqual([])
    await expect(server.serve({ action: 'read' })).resolves.toEqual({
      revision: 1,
      committed: '안녕',
      tentative: '',
      failure: null
    })
  })

  it('warms the recognizer from the status its focus warm-up asks, without hints', async () => {
    const { server, engine } = serverWith(false)
    await server.serve({ action: 'status', locale: 'ko' })
    await flush()
    expect(engine.prewarm).toHaveBeenCalledWith([])
  })

  it('warms nothing with the prewarm switch off, on the computer route, or on a binary without it', async () => {
    const off = serverWith(false, { prewarm: false })
    await off.server.serve({ action: 'status', locale: 'ko' })
    const computer = serverWith(false)
    computer.engine.readPreference.mockResolvedValue('computer')
    await computer.server.serve({ action: 'status', locale: 'ko' })
    const old = serverWith(false, {}, false)
    await old.server.serve({ action: 'status', locale: 'ko' })
    await flush()
    expect(off.engine.prewarm).not.toHaveBeenCalled()
    expect(computer.engine.prewarm).not.toHaveBeenCalled()
    expect(old.engine.prewarm).not.toHaveBeenCalled()
  })
})

describe('native speech server, page with the session extensions', () => {
  it('leaves prewarming to the page, which sends its vocabulary', async () => {
    const { server, engine } = serverWith(true, { hints: true })
    await server.serve({ action: 'status', locale: 'ko' })
    await flush()
    expect(engine.prewarm).not.toHaveBeenCalled()
    await expect(
      server.serve({ action: 'prewarm', locale: 'ko', hints: ['Zustand', ' Zustand ', 'Orca'] })
    ).resolves.toEqual({ state: 'ready', ms: 310, hints: 2 })
    expect(engine.prewarm).toHaveBeenCalledWith(['Zustand', 'Orca'])
  })

  it('answers a prewarm off when the switch is off, and strips hints when hints are off', async () => {
    const off = serverWith(true, { prewarm: false })
    await expect(off.server.serve({ action: 'prewarm', locale: 'ko', hints: [] })).resolves.toEqual(
      { state: 'off', ms: 0, hints: 0 }
    )
    expect(off.engine.prewarm).not.toHaveBeenCalled()
    const noHints = serverWith(true, { hints: false })
    await noHints.server.serve({ action: 'prewarm', locale: 'ko', hints: ['Zustand'] })
    expect(noHints.engine.prewarm).toHaveBeenCalledWith([])
  })

  it('sends capped hints on start and reports the start and the switches as info', async () => {
    const { server, engine } = serverWith(true, { hints: true, fastFinish: false })
    const reply = await server.serve({ action: 'start', locale: 'ko', hints: ['Orca', 'Orca'] })
    expect(engine.start).toHaveBeenCalledWith({ hints: ['Orca'], prewarm: true })
    expect(reply).toEqual({
      started: true,
      locale: 'ko-KR',
      reason: null,
      info: {
        prewarm: 'hit',
        hints: 2,
        hintCap: 100,
        hintsSupported: true,
        engine: 'speech',
        switches: { prewarm: true, push: true, fastFinish: false, hints: true }
      }
    })
    expect(speechStartResultSchema.safeParse(reply).success).toBe(true)
  })

  it('reports none for a binary that cannot prewarm', async () => {
    const { server, engine } = serverWith(true)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    engine.start.mockResolvedValueOnce({ started: true, locale: 'ko-KR' } as never)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    const reply = (await server.serve({ action: 'start', locale: 'ko' })) as {
      info: { prewarm: string; engine: string | null }
    }
    expect(reply.info.prewarm).toBe('none')
    expect(reply.info.engine).toBeNull()
  })

  it('pushes each newer text and a failure once, only while its session is live', async () => {
    const { server, text, error, pushed } = serverWith(true)
    text({ revision: 1, committed: 'early', tentative: '' })
    await server.serve({ action: 'start', locale: 'ko' })
    text({ revision: 2, committed: '', tentative: '안녕' })
    text({ revision: 2, committed: '', tentative: 'stale' })
    error('failed')
    error('busy')
    await server.serve({ action: 'cancel' })
    text({ revision: 9, committed: 'after', tentative: '' })
    expect(pushed).toEqual([
      { revision: 2, committed: '', tentative: '안녕', failure: null },
      { revision: 2, committed: '', tentative: '안녕', failure: 'failed' }
    ])
  })

  it('pushes nothing with the push switch off; the page reads instead', async () => {
    const { server, text, pushed } = serverWith(true, { push: false })
    await server.serve({ action: 'start', locale: 'ko' })
    text({ revision: 3, committed: 'a', tentative: '' })
    expect(pushed).toEqual([])
    await expect(server.serve({ action: 'read' })).resolves.toMatchObject({ revision: 3 })
  })
})

it('returns the Computer route even when phone recognition never answers', async () => {
  const server = createNativeSpeechServer(
    mountFixture<NativeSpeechEngine>({
      readPreference: async () => 'computer' as const,
      availability: () => new Promise<never>(() => {}),
      onText: () => {},
      onError: () => {}
    })
  )

  const reply = await server.serve({ action: 'status', locale: 'en-US' })
  expect(speechStatusResultSchema.parse(reply).preference).toBe('computer')
})
