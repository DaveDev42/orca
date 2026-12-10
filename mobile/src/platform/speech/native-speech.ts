import {
  BRIDGE_SPEECH_FAILURES,
  BRIDGE_SPEECH_HINT_CAP,
  BRIDGE_SPEECH_PREWARM_STATES,
  BRIDGE_SPEECH_PREWARM_USES,
  speechParamsSchema,
  type BridgeSpeechFailure,
  type BridgeSpeechPrewarm,
  type BridgeSpeechRead,
  type BridgeSpeechSessionInfo,
  type DictationEnginePreference
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import { capSpeechHints } from './speech-hints'
import {
  DEFAULT_ON_DEVICE_SPEECH_SWITCHES,
  type OnDeviceSpeechSwitches
} from '../../storage/on-device-speech-switches'

// The shell side of native.speech.act. The recognizer itself lives in the native audio module; this keeps its events
// between the page's polls and, for a page granted the session extensions, pushes each change to it.

// What a binary's start may report beyond started/locale; absent on binaries without prewarm.
export type NativeSpeechStartInfo = {
  prewarm?: string
  hints?: number
  hintsSupported?: boolean
  engine?: string
}

export type NativeSpeechEngine = {
  readonly availability: (
    locale: string
  ) => Promise<{ status: 'ready' | 'needs-download' | 'unsupported'; locale: string | null }>
  readonly start: (
    locale: string,
    options: { hints: readonly string[]; prewarm: boolean }
  ) => Promise<
    ({ started: true; locale: string } & NativeSpeechStartInfo) | { started: false; reason: string }
  >
  // Null on a binary that can't prewarm.
  readonly prewarm: (
    locale: string,
    hints: readonly string[]
  ) => Promise<{ state: string; ms: number; hints: number } | null>
  readonly canPrewarm: () => boolean
  readonly finish: () => Promise<string>
  readonly cancel: () => void
  readonly readPreference: () => Promise<DictationEnginePreference>
  readonly onText: (handler: (text: Omit<BridgeSpeechRead, 'failure'>) => void) => void
  readonly onError: (handler: (code: string) => void) => void
}

export type NativeSpeechServer = {
  readonly serve: (params: unknown) => Promise<unknown>
  // This phone promises audio never reaches the computer; only a page whose recognizer is armed may open the mic. Older pages stream to the computer and are refused.
  readonly mayCapture: () => Promise<boolean>
  readonly dispose: () => void
}

export type NativeSpeechServerOptions = {
  // Whether this page declared the session extensions (prewarm, hints, info, pushed text).
  readonly sessionGrant: () => boolean
  // Sends the page one speechText frame; false when it could not.
  readonly push: (read: BridgeSpeechRead) => boolean
  readonly switches: () => Promise<OnDeviceSpeechSwitches>
}

const NO_SESSION_GRANT: NativeSpeechServerOptions = {
  sessionGrant: () => false,
  push: () => false,
  switches: async () => DEFAULT_ON_DEVICE_SPEECH_SWITCHES
}

// armed: native's start resolved. Text before then may be a cancelled session's last words, so it's dropped;
// an error then is kept, because a recognizer that died while starting must not leave the page recording into nothing.
type Session = {
  text: Omit<BridgeSpeechRead, 'failure'>
  failure: BridgeSpeechFailure | null
  armed: boolean
  // Set for a page granted the extensions while the phone's push switch is on.
  push: ((read: BridgeSpeechRead) => void) | null
}

// The recognizer is one per phone, so its live session is per engine; each server holds only its own.
type EngineState = { live: Session | null }

const engineStates = new WeakMap<NativeSpeechEngine, EngineState>()

// A slow speech service is not an unsupported phone: callers ask again rather than remember it.
export function isSpeechBusyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'busy'
}

// A newer engine's code the shipped page does not know still means "use the computer".
function failureOf(code: string): BridgeSpeechFailure {
  return BRIDGE_SPEECH_FAILURES.find((known) => known === code) ?? 'failed'
}

function engineState(engine: NativeSpeechEngine): EngineState {
  const known = engineStates.get(engine)
  if (known !== undefined) {
    return known
  }
  const state: EngineState = { live: null }
  engineStates.set(engine, state)
  // Subscribed once per engine for the app's life, so no page session can miss or double an event.
  engine.onText((text) => {
    const live = state.live
    if (live?.armed === true && text.revision > live.text.revision) {
      live.text = text
      live.push?.({ ...text, failure: live.failure })
    }
  })
  engine.onError((code) => {
    const live = state.live
    if (live !== null && live.failure === null) {
      live.failure = failureOf(code)
      if (live.armed) {
        live.push?.({ ...live.text, failure: live.failure })
      }
    }
  })
  return state
}

function prewarmUse(raw: string | undefined): BridgeSpeechSessionInfo['prewarm'] {
  return BRIDGE_SPEECH_PREWARM_USES.find((known) => known === raw) ?? 'none'
}

function prewarmState(raw: string): BridgeSpeechPrewarm['state'] {
  return BRIDGE_SPEECH_PREWARM_STATES.find((known) => known === raw) ?? 'failed'
}

function engineName(raw: string | undefined): string | null {
  return typeof raw === 'string' && /^[a-z0-9-]{1,24}$/.test(raw) ? raw : null
}

export function createNativeSpeechServer(
  engine: NativeSpeechEngine,
  options: NativeSpeechServerOptions = NO_SESSION_GRANT
): NativeSpeechServer {
  const shared = engineState(engine)
  let session: Session | null = null

  // Another page's start takes the recognizer; this session is then over.
  function owned(): Session | null {
    return session !== null && session === shared.live ? session : null
  }

  function endSession(): void {
    if (owned() !== null) {
      shared.live = null
      engine.cancel()
    }
    session = null
  }

  async function status(locale: string): Promise<unknown> {
    // Answer the preference even when the recognizer can't say, so This phone never falls to the computer.
    // A slow service is reported as busy, never unsupported, so the page asks again on its next dictation.
    const [preference, available] = await Promise.all([
      engine.readPreference(),
      engine
        .availability(locale)
        .catch((error: unknown) => (isSpeechBusyError(error) ? ('busy' as const) : null))
    ])
    if (available === 'busy' || available === null) {
      return { status: available ?? 'unsupported', locale: null, preference }
    }
    // A page without the extensions never asks for a prewarm; its focus warm-up asks the status, so warm here (no
    // hints: it sends none). A page with them drives its own prewarm with its vocabulary.
    if (available.status === 'ready' && preference !== 'computer' && !options.sessionGrant()) {
      void options
        .switches()
        .then((switches) =>
          switches.prewarm && engine.canPrewarm() ? engine.prewarm(locale, []) : null
        )
        .catch(() => null)
    }
    return { status: available.status, locale: available.locale, preference }
  }

  async function prewarm(locale: string, hints: readonly string[]): Promise<BridgeSpeechPrewarm> {
    const [switches, preference] = await Promise.all([options.switches(), engine.readPreference()])
    if (!switches.prewarm || preference === 'computer' || !engine.canPrewarm()) {
      return { state: 'off', ms: 0, hints: 0 }
    }
    try {
      const warmed = await engine.prewarm(locale, switches.hints ? capSpeechHints(hints) : [])
      return warmed === null
        ? { state: 'off', ms: 0, hints: 0 }
        : {
            state: prewarmState(warmed.state),
            ms: Math.max(0, Math.round(warmed.ms)),
            hints: Math.max(0, Math.round(warmed.hints))
          }
    } catch (error) {
      return { state: isSpeechBusyError(error) ? 'busy' : 'failed', ms: 0, hints: 0 }
    }
  }

  async function start(locale: string, hints: readonly string[] | undefined): Promise<unknown> {
    endSession()
    const granted = options.sessionGrant()
    // Claim before the await so a cancel or another page's start meanwhile is seen; events count only once native's start resolves.
    const claimed: Session = {
      text: { revision: 0, committed: '', tentative: '' },
      failure: null,
      armed: false,
      push: null
    }
    session = claimed
    shared.live = claimed
    const switches = await options.switches().catch(() => DEFAULT_ON_DEVICE_SPEECH_SWITCHES)
    const sent = switches.hints ? capSpeechHints(hints ?? []) : []
    const started = await engine
      .start(locale, { hints: sent, prewarm: switches.prewarm })
      .catch(() => ({ started: false as const, reason: 'failed' }))
    const kept = session === claimed && shared.live === claimed
    // Cancelled while arming: stop what native armed, unless another page's start already replaced it.
    if (started.started && !kept && (shared.live === null || shared.live === claimed)) {
      engine.cancel()
    }
    if (!started.started || !kept) {
      if (shared.live === claimed) {
        shared.live = null
      }
      if (session === claimed) {
        session = null
      }
      return {
        started: false,
        locale: null,
        reason: started.started ? 'busy' : failureOf(started.reason)
      }
    }
    claimed.armed = true
    if (!granted) {
      return { started: true, locale: started.locale, reason: null }
    }
    if (switches.push) {
      claimed.push = (read) => {
        if (shared.live === claimed) {
          options.push(read)
        }
      }
    }
    const info: BridgeSpeechSessionInfo = {
      prewarm: prewarmUse(started.prewarm),
      hints: Math.max(0, Math.round(started.hints ?? 0)),
      hintCap: BRIDGE_SPEECH_HINT_CAP,
      hintsSupported: started.hintsSupported ?? null,
      engine: engineName(started.engine),
      switches: { ...switches }
    }
    return { started: true, locale: started.locale, reason: null, info }
  }

  function read(): unknown {
    const live = owned()
    // No session here means it was lost or taken; the page falls back to the computer.
    if (live === null) {
      return { revision: 0, committed: '', tentative: '', failure: 'failed' }
    }
    return { ...live.text, failure: live.failure }
  }

  async function finish(): Promise<unknown> {
    const live = owned()
    if (live === null) {
      return { text: null, failure: 'failed' }
    }
    try {
      const text = await engine.finish()
      return live.failure === null ? { text, failure: null } : { text: null, failure: live.failure }
    } catch {
      return { text: null, failure: live.failure ?? 'failed' }
    } finally {
      if (shared.live === live) {
        shared.live = null
      }
      if (session === live) {
        session = null
      }
    }
  }

  return {
    serve: async (params) => {
      const call = speechParamsSchema.parse(params)
      switch (call.action) {
        case 'status':
          return status(call.locale)
        case 'start':
          return start(call.locale, call.hints)
        case 'prewarm':
          return prewarm(call.locale, call.hints)
        case 'read':
          return read()
        case 'finish':
          return finish()
        case 'cancel':
          endSession()
          return {}
      }
    },
    mayCapture: async () => owned() !== null || (await engine.readPreference()) !== 'phone',
    dispose: endSession
  }
}
