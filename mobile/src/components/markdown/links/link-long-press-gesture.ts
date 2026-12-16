// RN Web's Text has no onLongPress, so the page times the hold itself. React Native's own default delay and a small slop keep a finger's drift from cancelling it.
export const LINK_LONG_PRESS_DELAY_MS = 500
export const LINK_LONG_PRESS_SLOP_PX = 10

export type LinkLongPressScheduler<Handle = unknown> = {
  set: (callback: () => void, delayMs: number) => Handle
  clear: (handle: Handle) => void
}

export type LinkLongPressGesture = {
  down: (x: number, y: number) => void
  move: (x: number, y: number) => void
  /** Ends the hold. Cancel on a scroll or a lost pointer. */
  cancel: () => void
  /** True once, for the click that follows a hold that already opened the chooser, so that click does not also tap. */
  consumeTapSuppression: () => boolean
}

export function createLinkLongPressGesture<Handle>(
  onLongPress: () => void,
  scheduler: LinkLongPressScheduler<Handle>,
  delayMs = LINK_LONG_PRESS_DELAY_MS,
  slopPx = LINK_LONG_PRESS_SLOP_PX
): LinkLongPressGesture {
  let handle: Handle | null = null
  let origin: { x: number; y: number } | null = null
  let suppressTap = false

  function cancel(): void {
    if (handle !== null) {
      scheduler.clear(handle)
    }
    handle = null
    origin = null
  }

  return {
    down(x, y) {
      cancel()
      suppressTap = false
      origin = { x, y }
      handle = scheduler.set(() => {
        handle = null
        origin = null
        suppressTap = true
        onLongPress()
      }, delayMs)
    },
    move(x, y) {
      if (origin !== null && Math.hypot(x - origin.x, y - origin.y) > slopPx) {
        cancel()
      }
    },
    cancel,
    consumeTapSuppression() {
      const suppressed = suppressTap
      suppressTap = false
      return suppressed
    }
  }
}
