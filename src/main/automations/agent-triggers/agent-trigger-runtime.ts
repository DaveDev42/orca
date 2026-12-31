// Session event rules on the runtime's scheduler: nothing runs while no enabled automation has one.
import { rm } from 'node:fs/promises'
import { AGENT_TRIGGER_RUNS_PER_HOUR } from '#shared/automation-agent-triggers'
import { AGENT_OWNERS_MAX } from '#shared/agent-conversations/events/agent-event-contracts'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { botOwnerNoticeText } from '../../bots/core/bot-owner-notice-copy'
import {
  notifyBotCouldNotFinish,
  runtimeBotOwnerNotice
} from '../../bots/automations/bot-could-not-finish'
import type { Store } from '../../persistence/loading-store/store'
import { agentOwners } from '../../runtime/agent-conversations/events/agent-event-owners'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AutomationService } from '../automation-service'
import { agentTriggerListeners, hasEnabledAgentRule } from './agent-trigger-listeners'
import { agentTriggerStatePath } from './agent-trigger-state'
import type { AgentTriggerWatcher } from './agent-trigger-watcher'

const watchers = new WeakMap<OrcaRuntimeService['parts']['host'], AgentTriggerWatcher>()

/** Whether a server some rule listens on turned out to keep no record of session events. */
export function agentTriggerHostTooOld(runtime: {
  parts: Pick<OrcaRuntimeService['parts'], 'host'>
}): (hostKey: string) => boolean {
  return (hostKey) => watchers.get(runtime.parts.host)?.tooOld(hostKey) ?? false
}

export function bindAgentTriggersToAutomations(
  service: Pick<AutomationService, 'onTick' | 'stop'>,
  store: Pick<Store, 'listAutomations'>,
  runtime: OrcaRuntimeService
): void {
  let watcher: AgentTriggerWatcher | null = null
  let loading: Promise<void> | null = null
  let stopped = false
  let forgotPlaces = false
  const look = (): void => {
    if (stopped) {
      return
    }
    if (watcher) {
      void watcher.sync()
      return
    }
    if (!hasEnabledAgentRule(store.listAutomations())) {
      if (!forgotPlaces) {
        forgotPlaces = true
        // A rule made later starts from then, not from where an earlier one left off.
        void rm(agentTriggerStatePath(), { force: true }).catch(() => undefined)
      }
      return
    }
    loading ??= load()
      .catch((error: unknown) => console.warn('[agent-triggers] could not start', error))
      .finally(() => {
        loading = null
      })
  }
  const load = async (): Promise<void> => {
    const loaded = await loadWatcher(store, runtime)
    if (stopped) {
      return
    }
    watcher = loaded
    watchers.set(runtime.parts.host, loaded)
    await loaded.sync()
  }
  const unsubscribe = runtime.parts.events.clientEvents.on(
    (event) => {
      if (event.type === 'automationsChanged' && event.reason === 'definition') {
        look()
      }
    },
    { consumesTerminalSideEffects: false }
  )
  const before = service.onTick
  service.onTick = () => {
    before?.()
    look()
  }
  const stop = service.stop.bind(service)
  service.stop = () => {
    stopped = true
    unsubscribe()
    watcher?.stop()
    watchers.delete(runtime.parts.host)
    stop()
  }
}

async function loadWatcher(
  store: Pick<Store, 'listAutomations'>,
  runtime: OrcaRuntimeService
): Promise<AgentTriggerWatcher> {
  const [
    { AgentTriggerWatcher },
    { AgentTriggerPlaces },
    { readAgentTriggerState, writeAgentTriggerState },
    { agentTriggerHostReads },
    { ownSessionTest },
    { deliverAgentRun }
  ] = await Promise.all([
    import('./agent-trigger-watcher'),
    import('./agent-trigger-places'),
    import('./agent-trigger-state'),
    import('./agent-trigger-hosts'),
    import('./agent-trigger-own-sessions'),
    import('./agent-trigger-delivery')
  ])
  const userDataPath = getAppEnvironment().getPath('userData')
  const { automations } = runtime.parts.commands
  const delivery = {
    runs: (automationId: string) => automations.listRuns(automationId),
    runForEvent: automations.runForEvent.bind(automations),
    capReached: (automationId: string) => tellCapReached(runtime, automationId),
    now: Date.now
  }
  return new AgentTriggerWatcher({
    targets: () => agentTriggerListeners(store.listAutomations(), userDataPath),
    reads: (environmentId) => agentTriggerHostReads(runtime, userDataPath, environmentId),
    places: new AgentTriggerPlaces(await readAgentTriggerState(), writeAgentTriggerState),
    owners: async (agents, here) => {
      const { sessions } = await agentOwners(
        runtime,
        agents.slice(0, AGENT_OWNERS_MAX).map(({ paneKey, dispatchId }) => ({
          here,
          paneKey,
          ...(dispatchId ? { dispatchId } : {})
        }))
      )
      return sessions
    },
    ownSessions: () => ownSessionTest(runtime),
    deliver: (automationId, run) => deliverAgentRun(delivery, automationId, run),
    now: Date.now
  })
}

function tellCapReached(runtime: OrcaRuntimeService, automationId: string): void {
  const automation = runtime.parts.commands.automations.list().find(({ id }) => id === automationId)
  const bot = runtime.parts.bots.records.list().find(({ id }) => id === automation?.bot?.botId)
  if (automation && bot) {
    notifyBotCouldNotFinish(runtimeBotOwnerNotice(runtime), bot, automation, {
      title: botOwnerNoticeText('automationNeedsLook', { bot: bot.name }),
      body: botOwnerNoticeText('sessionEventsHourlyCap', {
        automation: automation.name,
        limit: AGENT_TRIGGER_RUNS_PER_HOUR
      })
    })
  }
}
