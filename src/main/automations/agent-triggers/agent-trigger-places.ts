// The automations' places in each host's record, in memory and in their file. The file may lag, never
// lead: whatever it lacks is read from the record again, and the same event starts nothing twice.
import { CoalescingFileWriter } from '../../filesystem/coalescing-file-writer'
import type { AgentTriggerPlace, AgentTriggerState, PendingAgentRun } from './agent-trigger-state'

export class AgentTriggerPlaces {
  private readonly file: CoalescingFileWriter<AgentTriggerState>

  constructor(
    private state: AgentTriggerState,
    write: (state: AgentTriggerState) => Promise<boolean>
  ) {
    this.file = new CoalescingFileWriter(write)
  }

  get(automationId: string, hostKey: string): AgentTriggerPlace | null {
    return this.state[automationId]?.[hostKey] ?? null
  }

  /** Many places at once, so no event is passed without the run it left owed. */
  set(hostKey: string, places: ReadonlyMap<string, AgentTriggerPlace>): void {
    const next = { ...this.state }
    for (const [automationId, place] of places) {
      next[automationId] = { ...next[automationId], [hostKey]: place }
    }
    this.save(next)
  }

  updatePending(
    automationId: string,
    hostKey: string,
    update: (pending: readonly PendingAgentRun[]) => PendingAgentRun[]
  ): void {
    const place = this.get(automationId, hostKey)
    if (place) {
      this.set(hostKey, new Map([[automationId, { ...place, pending: update(place.pending) }]]))
    }
  }

  /** Forgets every place no longer listened from; listening there again starts from then. */
  keepOnly(listens: (automationId: string, hostKey: string) => boolean): void {
    const kept = Object.entries(this.state).flatMap(([automationId, hosts]) => {
      const left = Object.entries(hosts).filter(([hostKey]) => listens(automationId, hostKey))
      return left.length > 0 ? [[automationId, Object.fromEntries(left)] as const] : []
    })
    const next = Object.fromEntries(kept)
    if (JSON.stringify(next) !== JSON.stringify(this.state)) {
      this.save(next)
    }
  }

  private save(state: AgentTriggerState): void {
    this.state = state
    this.file.save(state)
  }
}
