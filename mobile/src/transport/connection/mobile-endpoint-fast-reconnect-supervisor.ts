import { MobileEndpointSupervisor } from './mobile-endpoint-supervisor'
import type { MobileEndpointSupervisorDependencies } from './mobile-endpoint-supervisor-contract'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'
import type { MobileRelayEndpoint } from '../../../../src/shared/remote-runtime/relay/mobile-relay-credential-contract'
import type { ForegroundNudgeReason } from './connection-state'
import { isLongAbsence, MobileFreshDialRace } from './mobile-endpoint-fresh-dial-race'
import { noteConnectRace } from '../../diagnostics/connect-trace/connect-trace-notes'

/**
 * Fork: the upstream endpoint supervisor plus the fresh dial race (see mobile-endpoint-fresh-dial-race.ts). It
 * starts a race after a return from the background that lasted at least the desktop's reaper window, and on a
 * network move on a direct path reported while in the foreground. Shorter absences and every other nudge take the upstream path.
 * Kept out of the upstream file, which is at its line budget.
 */
export class FastReconnectSupervisor extends MobileEndpointSupervisor {
  private readonly freshRace: MobileFreshDialRace
  private readonly clock: () => number
  // When the app left the foreground, for the length of the stay when it returns.
  private leftAt: number | null = null
  private inForeground = true

  constructor(
    logical: StableLogicalRpcClient,
    hostId: string,
    relay: MobileRelayEndpoint,
    dependencies: MobileEndpointSupervisorDependencies
  ) {
    const suspect: { race: MobileFreshDialRace | null } = { race: null }
    // A prototype link keeps the caller's getters (the saved direct endpoint follows a moved desktop) live.
    const withSuspect: MobileEndpointSupervisorDependencies = Object.create(dependencies, {
      directSuspect: { value: () => suspect.race?.racesRelayAgainstDirect() ?? false }
    })
    super(logical, hostId, relay, withSuspect)
    this.clock = dependencies.now
    this.freshRace = new MobileFreshDialRace({
      logical,
      now: dependencies.now,
      isActive: () => this.isActive(),
      directUnavailable: () => Boolean(dependencies.directUnavailable),
      directPath: () => dependencies.directPath,
      openDirect: () => dependencies.openDirect(),
      raceRelay: (inboundBefore, resumeGeneration) =>
        this.hedgeForegroundResume({
          cancelIfAnswered: () => {
            const latest = logical.getLastInboundAt?.()
            return latest != null && latest !== inboundBefore
          },
          resumeGeneration,
          endsWithSession: false
        }),
      note: (note) => noteConnectRace(hostId, note)
    })
    suspect.race = this.freshRace
    const upstreamNudge = this.nudge
    this.nudge = (reason: ForegroundNudgeReason): void => {
      upstreamNudge(reason)
      // A network move on a direct path; on Relay the upstream network hedge dials the spare.
      if (reason === 'network-change' && this.isActive()) {
        this.freshRace.start('network-change')
      }
    }
  }

  override setForeground(foreground: boolean, fromBackground = true): void {
    const now = this.clock()
    if (!foreground) {
      if (this.inForeground) {
        this.leftAt = now
      }
      this.freshRace.cancel()
    }
    const awayMs = foreground && fromBackground && this.leftAt !== null ? now - this.leftAt : null
    if (foreground) {
      this.leftAt = null
    }
    this.inForeground = foreground
    super.setForeground(foreground, fromBackground)
    // Past the desktop's reaper window a direct socket is almost surely gone: dial direct and Relay at once.
    if (foreground && isLongAbsence(awayMs)) {
      this.freshRace.start('long-resume')
    }
  }

  override stop(): void {
    this.freshRace.cancel()
    super.stop()
  }
}
