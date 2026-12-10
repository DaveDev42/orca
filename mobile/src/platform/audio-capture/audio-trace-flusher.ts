// Ships the phone's native audio trace (the last ~2000 `[orca-audio]` lines, state and route text only) to the
// connected desktop, so a dictation done away from a cable leaves a readable file on the host. The unsent lines
// are the native ring itself: this module keeps only a per-host cursor (the last step the host acknowledged), so
// lines written while a host was offline go out on the next connect and the ring drops the oldest if it
// overflowed first. Memory only; nothing is written to disk on the phone.

export type AudioTraceLine = { ms: number; step: number; text: string }
export type AudioTraceRead = {
  boot: string
  lastStep: number
  dropped: number
  lines: readonly AudioTraceLine[]
}

/** The wire shape of one line: phone time, step, text. */
export type AudioTraceWireLine = { ms: number; n: number; t: string }
export type AudioTraceBatch = { boot: string; lines: AudioTraceWireLine[] }

/** `unsupported`: the host refused the method (a desktop from before it); stop sending until it reconnects. */
export type AudioTraceSendResult = 'ok' | 'unsupported'

export const AUDIO_TRACE_BATCH_LINES = 300
export const AUDIO_TRACE_MAX_BATCHES_PER_FLUSH = 8
export const AUDIO_TRACE_RETRY_MS = 10_000
export const AUDIO_TRACE_MAX_CONSECUTIVE_FAILURES = 3

export type AudioTraceFlusherDeps<Sink> = {
  /** Lines after `afterStep`, oldest first, at most `limit`. Null when the binary has no trace. */
  readonly read: (afterStep: number, limit: number) => AudioTraceRead | null
  /** Writes one session-state line before a flush so the batch starts from a known state. */
  readonly mark?: (label: string) => void
  /** Rejects on a transport failure (retried); resolves `unsupported` when the host refuses the method. */
  readonly send: (sink: Sink, batch: AudioTraceBatch) => Promise<AudioTraceSendResult>
  readonly setTimer: (run: () => void, ms: number) => unknown
  readonly clearTimer: (timer: unknown) => void
  readonly now?: () => number
  readonly batchLines?: number
  readonly retryMs?: number
}

export type AudioTraceFlusher<Sink> = {
  /** A host became reachable. Flushes what it has not seen, shortly. Returns the detach for that connection. */
  readonly attach: (key: string, sink: Sink) => () => void
  /** Flush after `delayMs` (an earlier pending flush wins). The reason is written into the trace as a state line. */
  readonly request: (reason: string, delayMs: number) => void
  /** Flush now; resolves when every attached host has been tried. */
  readonly flushNow: (reason: string) => Promise<void>
}

type SinkState<Sink> = {
  sink: Sink | null
  boot: string | null
  /** The last step this host acknowledged in `boot`. */
  acked: number
  unsupported: boolean
  failures: number
}

export function createAudioTraceFlusher<Sink>(
  deps: AudioTraceFlusherDeps<Sink>
): AudioTraceFlusher<Sink> {
  const batchLines = deps.batchLines ?? AUDIO_TRACE_BATCH_LINES
  const retryMs = deps.retryMs ?? AUDIO_TRACE_RETRY_MS
  // Kept after a disconnect on purpose: the cursor is what makes the next connect send only what is new.
  const states = new Map<string, SinkState<Sink>>()
  let timer: unknown = null
  let timerDueAt = Infinity
  let timerReason = ''
  let running: Promise<void> | null = null
  let rerunReason: string | null = null
  const now = deps.now ?? Date.now

  function clearPending(): void {
    if (timer !== null) {
      deps.clearTimer(timer)
      timer = null
    }
    timerDueAt = Infinity
  }

  function request(reason: string, delayMs: number): void {
    const dueAt = now() + delayMs
    if (timer !== null && timerDueAt <= dueAt) {
      return
    }
    clearPending()
    timerDueAt = dueAt
    timerReason = reason
    timer = deps.setTimer(() => {
      timer = null
      timerDueAt = Infinity
      void flushNow(timerReason)
    }, delayMs)
  }

  async function flushSink(state: SinkState<Sink>): Promise<void> {
    for (let batchIndex = 0; batchIndex < AUDIO_TRACE_MAX_BATCHES_PER_FLUSH; batchIndex += 1) {
      const sink = state.sink
      if (sink === null) {
        return
      }
      let read = deps.read(state.acked, batchLines)
      if (read === null) {
        return
      }
      if (state.boot !== null && read.boot !== state.boot) {
        // A new app launch numbers its steps from 1 again.
        state.acked = 0
        read = deps.read(0, batchLines)
        if (read === null) {
          return
        }
      }
      state.boot = read.boot
      const first = read.lines[0]
      if (first === undefined) {
        return
      }
      const lines: AudioTraceWireLine[] = read.lines.map((line) => ({
        ms: line.ms,
        n: line.step,
        t: line.text
      }))
      if (read.dropped > 0) {
        // Say so in the file instead of leaving a silent gap; the step just before the first kept line is unused.
        lines.unshift({
          ms: first.ms,
          n: first.step - 1,
          t: `trace: ${read.dropped} earlier lines were dropped before they could be sent`
        })
      }
      let result: AudioTraceSendResult
      try {
        result = await deps.send(sink, { boot: read.boot, lines })
      } catch {
        // A transport failure may or may not have reached the host; the host drops a resent (boot, step).
        state.failures += 1
        if (state.failures < AUDIO_TRACE_MAX_CONSECUTIVE_FAILURES) {
          request('retry', retryMs)
        }
        return
      }
      if (result === 'unsupported') {
        state.unsupported = true
        return
      }
      state.failures = 0
      const last = read.lines.at(-1)
      state.acked = last === undefined ? state.acked : last.step
      if (read.lines.length < batchLines) {
        return
      }
    }
    // More than a flush's worth is waiting; keep going shortly instead of holding the loop.
    request('backlog', 1_000)
  }

  async function runFlush(reason: string): Promise<void> {
    try {
      deps.mark?.(reason)
    } catch {
      // The state line is best effort.
    }
    for (const state of states.values()) {
      if (state.sink === null || state.unsupported) {
        continue
      }
      await flushSink(state)
    }
  }

  function flushNow(reason: string): Promise<void> {
    clearPending()
    if (running !== null) {
      rerunReason = reason
      return running
    }
    const run = runFlush(reason)
      .catch(() => undefined)
      .finally(() => {
        running = null
        const again = rerunReason
        rerunReason = null
        if (again !== null) {
          void flushNow(again)
        }
      })
    running = run
    return run
  }

  function attach(key: string, sink: Sink): () => void {
    const existing = states.get(key)
    const state: SinkState<Sink> = existing ?? {
      sink: null,
      boot: null,
      acked: 0,
      unsupported: false,
      failures: 0
    }
    state.sink = sink
    // A reconnect may land on an upgraded desktop; ask again once.
    state.unsupported = false
    state.failures = 0
    states.set(key, state)
    request('connect', 1_500)
    return () => {
      if (state.sink === sink) {
        state.sink = null
      }
    }
  }

  return { attach, request, flushNow }
}

/** The trace as plain text for the clipboard: ISO time, step, text. */
export function formatAudioTrace(read: AudioTraceRead, header: string): string {
  const rows = read.lines.map(
    (line) => `${new Date(line.ms).toISOString()} #${line.step} ${line.text}`
  )
  const dropped = read.dropped > 0 ? [`(${read.dropped} earlier lines were dropped)`] : []
  return [header, `boot=${read.boot} lines=${read.lines.length}`, ...dropped, ...rows].join('\n')
}
