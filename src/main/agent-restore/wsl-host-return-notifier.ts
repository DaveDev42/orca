/** After a WSL distro's panes are lost (terminate, shutdown, VM restart) with the app still up,
 *  tell renderers once the distro runs again, so they resume the agent tabs it took down. */

const POLL_MS = 15_000
const GIVE_UP_MS = 6 * 60 * 60 * 1000

type Deps = {
  isRunning: (distro: string) => Promise<boolean>
  broadcast: (distro: string) => void
  setTimer: (callback: () => void, ms: number) => unknown
  now: () => number
}

export class WslHostReturnNotifier {
  private readonly watching = new Set<string>()

  constructor(private readonly deps: Deps) {}

  /** Every lost pane of one terminate calls this; one watch per distro covers them all. */
  noteHostLoss(distro: string): void {
    const key = distro.trim().toLowerCase()
    if (!key || this.watching.has(key)) {
      return
    }
    this.watching.add(key)
    const deadline = this.deps.now() + GIVE_UP_MS
    const poll = (): void => {
      void this.deps
        .isRunning(distro)
        .catch(() => false)
        .then((running) => {
          if (running) {
            this.watching.delete(key)
            this.deps.broadcast(distro)
          } else if (this.deps.now() >= deadline) {
            this.watching.delete(key)
          } else {
            this.deps.setTimer(poll, POLL_MS)
          }
        })
    }
    // A reboot verdict means it already runs again; a lost one usually needs a while.
    this.deps.setTimer(poll, 0)
  }
}

let notifier: WslHostReturnNotifier | null = null
let broadcaster: ((distro: string) => void) | null = null

/** The IPC registration installs the sender; before that a loss is still watched, not sent. */
export function setWslHostReturnBroadcaster(send: (distro: string) => void): void {
  broadcaster = send
}

export function noteWslHostLossForAgentRestore(distro: string): void {
  notifier ??= new WslHostReturnNotifier({
    isRunning: async (name) => {
      const { isWslDistroRunningForBackgroundWork } =
        await import('../wsl/discovery/wsl-background-distro-gate')
      return isWslDistroRunningForBackgroundWork(name)
    },
    broadcast: (name) => broadcaster?.(name),
    setTimer: (callback, ms) => setTimeout(callback, ms).unref?.(),
    now: () => Date.now()
  })
  notifier.noteHostLoss(distro)
}
