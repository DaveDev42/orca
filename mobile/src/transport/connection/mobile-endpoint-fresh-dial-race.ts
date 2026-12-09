import type { RpcClient } from '../rpc/rpc-client-contract'
import type { MobileConnectionPath, StableLogicalRpcClient } from './stable-logical-rpc-client'
import type { ScheduleTimer } from '../../platform/timer-scheduler'
import { RELAY_FOREGROUND_HEDGE_MS } from '../relay/mobile-relay-background-grace'
import type { ConnectRaceNote } from '../../diagnostics/connect-trace/connect-trace-notes'

// Fork: when the socket in use is probably dead, dial a fresh one at once and race it against the old socket's
// liveness probe instead of waiting the probe out (4 s, or 2 x 4 s for Tailscale and Relay after a network move).
// The first to prove itself wins: the fresh session by authenticating (the logical client cuts over and closes
// the old one), the old one by any authenticated inbound frame (the fresh dial is withdrawn and closed).
//
// Only two triggers race; everything else keeps the upstream path (decisive probe, 750 ms Relay hedge):
// - a return from the background after at least the desktop's reaper window, which has by then closed a
//   suspended phone's direct socket (15 s heartbeat x 3 misses), so it rarely answers. On direct, a fresh
//   direct dial and Relay (when the host has a Relay route) start at t=0. On Relay the upstream foreground
//   hedge already races a silent retained Relay after 750 ms, so that case is left to it;
// - a network move reported while in the foreground, where the old socket may or may not survive. On direct
//   a fresh direct dial starts at t=0; on Relay a replacement starts if Relay stays silent for 750 ms (each
//   Relay dial opens a billed splice, and iOS repeats network callbacks for one move).

/** The desktop terminates a socket after three missed 15 s heartbeats. */
export const DESKTOP_REAPER_WINDOW_MS = 45_000
/** iOS repeats network callbacks for one move; a race does not restart sooner than this. */
export const FRESH_RACE_MIN_INTERVAL_MS = 2_000

export type FreshRaceReason = 'long-resume' | 'network-change'

/** Whether a stay in the background was long enough that the desktop has closed the old socket. */
export function isLongAbsence(awayMs: number | null): boolean {
  return awayMs !== null && awayMs >= DESKTOP_REAPER_WINDOW_MS
}

/** The race is over for the fresh leg once anything cut over, or the old socket was heard from. Same test as the
 * upstream foreground hedge's (`isForegroundHedgeSuperseded`), which the Relay leg runs through. */
export function isFreshRaceSuperseded(
  logical: Pick<StableLogicalRpcClient, 'getGeneration' | 'getState' | 'getLastInboundAt'>,
  inboundBefore: number,
  generation: number
): boolean {
  if (logical.getGeneration() !== generation) {
    return true
  }
  const latest = logical.getLastInboundAt?.()
  return logical.getState() === 'connected' && latest != null && latest !== inboundBefore
}

export type FreshDialRaceDependencies = {
  logical: StableLogicalRpcClient
  setTimer: ScheduleTimer
  clearTimer: typeof clearTimeout
  now: () => number
  isActive: () => boolean
  directUnavailable: () => boolean
  directPath: () => Exclude<MobileConnectionPath, 'relay'>
  openDirect: () => RpcClient
  /** The upstream foreground hedge: a replacement Relay that withdraws once the old session answers. */
  raceRelay: (inboundBefore: number, generation: number) => Promise<void>
  note: (note: ConnectRaceNote) => void
}

type RunningRace = {
  generation: number
  inboundBefore: number
  started: boolean
  settled: boolean
  relayAgainstDirect: boolean
  relayTimer: ReturnType<typeof setTimeout> | null
  cleanup: Array<() => void>
}

export class MobileFreshDialRace {
  private running: RunningRace | null = null
  private lastStartedAt = Number.NEGATIVE_INFINITY

  constructor(private readonly deps: FreshDialRaceDependencies) {}

  isRunning(): boolean {
    return this.running !== null
  }

  /** While true, a direct session that still reports connected is the suspect being raced, not a winner. */
  racesRelayAgainstDirect(): boolean {
    return this.running?.relayAgainstDirect === true
  }

  /** Starts a race for `reason`; false when the upstream path keeps the decision. */
  start(reason: FreshRaceReason): boolean {
    const { logical } = this.deps
    if (!this.deps.isActive() || this.running) {
      return false
    }
    // A socket that already dropped redials on its own; that redial is fresh already.
    if (logical.getState() !== 'connected') {
      return false
    }
    const now = this.deps.now()
    if (now - this.lastStartedAt < FRESH_RACE_MIN_INTERVAL_MS) {
      return false
    }
    // Without authenticated-inbound tracking the old socket could never be shown alive.
    const inboundBefore = logical.getLastInboundAt?.()
    if (inboundBefore == null) {
      return false
    }
    const path = logical.getActivePath()
    const direct = path !== 'relay' && !this.deps.directUnavailable()
    const relayDelayMs =
      path === 'relay'
        ? reason === 'network-change'
          ? RELAY_FOREGROUND_HEDGE_MS
          : null
        : reason === 'long-resume'
          ? 0
          : null
    if (!direct && relayDelayMs === null) {
      return false
    }
    this.lastStartedAt = now
    const race: RunningRace = {
      generation: logical.getGeneration(),
      inboundBefore,
      started: false,
      settled: false,
      relayAgainstDirect: path !== 'relay' && relayDelayMs !== null,
      relayTimer: null,
      cleanup: []
    }
    this.running = race
    const superseded = (): boolean =>
      this.running !== race ||
      !this.deps.isActive() ||
      isFreshRaceSuperseded(logical, race.inboundBefore, race.generation)
    const check = (): void => this.check(race)
    race.cleanup.push(logical.onStateChange(check))
    const unsubscribeInbound = logical.onInbound?.(check)
    if (unsubscribeInbound) {
      race.cleanup.push(unsubscribeInbound)
    }

    const legs: Promise<void>[] = []
    if (direct) {
      this.begin(race)
      legs.push(
        logical.migrateTo(this.deps.openDirect(), this.deps.directPath(), undefined, superseded)
      )
    }
    if (relayDelayMs !== null) {
      legs.push(this.relayLeg(race, relayDelayMs, superseded))
    }
    void Promise.allSettled(legs).then(() => {
      this.check(race)
      this.settle(race, 'failed')
    })
    return true
  }

  /** Withdraws a race (background, stop); legs still in flight abort at their next check. */
  cancel(): void {
    const race = this.running
    if (race) {
      this.finish(race)
    }
  }

  private relayLeg(race: RunningRace, delayMs: number, superseded: () => boolean): Promise<void> {
    const dial = (): Promise<void> => {
      if (superseded()) {
        return Promise.resolve()
      }
      this.begin(race)
      return this.deps.raceRelay(race.inboundBefore, race.generation)
    }
    if (delayMs === 0) {
      return dial()
    }
    return new Promise<void>((resolve) => {
      race.relayTimer = this.deps.setTimer(() => {
        race.relayTimer = null
        void dial().finally(resolve)
      }, delayMs)
      race.cleanup.push(() => {
        if (race.relayTimer !== null) {
          this.deps.clearTimer(race.relayTimer)
          race.relayTimer = null
          resolve()
        }
      })
    })
  }

  private begin(race: RunningRace): void {
    if (!race.started && this.running === race) {
      race.started = true
      this.deps.note('start')
    }
  }

  private check(race: RunningRace): void {
    if (race.settled || this.running !== race) {
      return
    }
    const { logical } = this.deps
    if (logical.getGeneration() !== race.generation) {
      this.settle(race, 'fresh')
    } else if (isFreshRaceSuperseded(logical, race.inboundBefore, race.generation)) {
      this.settle(race, 'old')
    }
  }

  private settle(race: RunningRace, outcome: Exclude<ConnectRaceNote, 'start'>): void {
    if (race.settled || this.running !== race) {
      return
    }
    race.settled = true
    if (race.started) {
      this.deps.note(outcome)
    }
    this.finish(race)
  }

  private finish(race: RunningRace): void {
    race.settled = true
    if (this.running === race) {
      this.running = null
    }
    for (const cleanup of race.cleanup.splice(0)) {
      cleanup()
    }
  }
}
