import { describe, expect, it } from 'vitest'
import { createLinkLongPressGesture, type LinkLongPressScheduler } from './link-long-press-gesture'

function fakeClock() {
  let now = 0
  let next = 1
  const timers = new Map<number, { at: number; run: () => void }>()
  const scheduler: LinkLongPressScheduler = {
    set: (run, delay) => {
      const id = next++
      timers.set(id, { at: now + delay, run })
      return id
    },
    clear: (handle) => void timers.delete(handle as number)
  }
  return {
    scheduler,
    advance(ms: number) {
      now += ms
      for (const [id, timer] of timers) {
        if (timer.at <= now) {
          timers.delete(id)
          timer.run()
        }
      }
    }
  }
}

describe('link long-press gesture', () => {
  it('fires once after 500 ms of holding and suppresses the click that follows', () => {
    const clock = fakeClock()
    let fired = 0
    const gesture = createLinkLongPressGesture(() => fired++, clock.scheduler)
    gesture.down(10, 10)
    clock.advance(499)
    expect(fired).toBe(0)
    clock.advance(1)
    expect(fired).toBe(1)
    expect(gesture.consumeTapSuppression()).toBe(true)
    expect(gesture.consumeTapSuppression()).toBe(false)
  })

  it('does not fire or suppress a tap that ends before the delay', () => {
    const clock = fakeClock()
    let fired = 0
    const gesture = createLinkLongPressGesture(() => fired++, clock.scheduler)
    gesture.down(10, 10)
    clock.advance(200)
    gesture.cancel()
    clock.advance(1000)
    expect(fired).toBe(0)
    expect(gesture.consumeTapSuppression()).toBe(false)
  })

  it('cancels when the pointer moves past the slop but not within it', () => {
    const clock = fakeClock()
    let fired = 0
    const gesture = createLinkLongPressGesture(() => fired++, clock.scheduler)
    gesture.down(100, 100)
    gesture.move(105, 104)
    clock.advance(500)
    expect(fired).toBe(1)
    gesture.down(100, 100)
    gesture.move(100, 112)
    clock.advance(1000)
    expect(fired).toBe(1)
  })

  it('forgets a suppression from an earlier hold when a new press starts', () => {
    const clock = fakeClock()
    const gesture = createLinkLongPressGesture(() => {}, clock.scheduler)
    gesture.down(0, 0)
    clock.advance(500)
    gesture.down(0, 0)
    expect(gesture.consumeTapSuppression()).toBe(false)
  })
})
