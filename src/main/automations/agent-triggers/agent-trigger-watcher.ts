// One follower per host that some enabled automation listens on, and none when nobody does.
import { AgentTriggerFollower, type AgentTriggerFollowerDeps } from './agent-trigger-follower'
import type { AgentTriggerHostReads } from './agent-trigger-hosts'
import type { AgentTriggerHostListeners } from './agent-trigger-listeners'
import type { AgentTriggerPlaces } from './agent-trigger-places'

export type AgentTriggerWatcherDeps = Omit<
  AgentTriggerFollowerDeps,
  'listeners' | 'reads' | 'places'
> & {
  /** Reads the rules and the servers' switches as they are now; throws when it can't. */
  targets(): Promise<Map<string, AgentTriggerHostListeners>>
  reads(environmentId: string | null): AgentTriggerHostReads
  places: AgentTriggerPlaces
}

export class AgentTriggerWatcher {
  private readonly followers = new Map<
    string,
    { follower: AgentTriggerFollower; stop: AbortController }
  >()
  private stopped = false
  private syncing: Promise<void> | null = null
  private again = false

  constructor(private readonly deps: AgentTriggerWatcherDeps) {}

  /** Matches the followers to the rules and switches as they are now. */
  sync(): Promise<void> {
    this.again = true
    this.syncing ??= this.syncUntilCurrent().finally(() => {
      this.syncing = null
    })
    return this.syncing
  }

  stop(): void {
    this.stopped = true
    for (const { stop } of this.followers.values()) {
      stop.abort()
    }
    this.followers.clear()
  }

  tooOld(hostKey: string): boolean {
    return this.followers.get(hostKey)?.follower.tooOld ?? false
  }

  private async syncUntilCurrent(): Promise<void> {
    while (this.again && !this.stopped) {
      this.again = false
      try {
        this.apply(await this.deps.targets())
      } catch (error) {
        // An unreadable server list must not make anyone lose their place.
        console.warn('[agent-triggers] could not read which hosts to listen on', error)
      }
    }
  }

  private apply(targets: ReadonlyMap<string, AgentTriggerHostListeners>): void {
    if (this.stopped) {
      return
    }
    const { places } = this.deps
    places.keepOnly(
      (automationId, hostKey) =>
        targets.get(hostKey)?.listeners.some(({ automation }) => automation.id === automationId) ===
        true
    )
    for (const [hostKey, { stop }] of this.followers) {
      if (!targets.has(hostKey)) {
        stop.abort()
        this.followers.delete(hostKey)
      }
    }
    for (const [hostKey, { host, listeners }] of targets) {
      const running = this.followers.get(hostKey)
      if (!running) {
        this.start(host)
      } else if (listeners.some(({ automation }) => !places.get(automation.id, hostKey))) {
        running.follower.wake()
      }
    }
  }

  private start(host: AgentTriggerHostListeners['host']): void {
    const stop = new AbortController()
    const follower = new AgentTriggerFollower(host, {
      ...this.deps,
      reads: this.deps.reads(host.environmentId),
      listeners: async (hostKey) => (await this.deps.targets()).get(hostKey)?.listeners ?? []
    })
    this.followers.set(host.key, { follower, stop })
    void follower.follow(stop.signal).finally(() => {
      if (this.followers.get(host.key)?.follower === follower) {
        this.followers.delete(host.key)
        // It ended because nobody listens; whoever began since then gets a new one.
        void this.sync()
      }
    })
  }
}
