import type { Point } from './cross-site-frame-geometry'

// Page-level wheel events do not scroll an out-of-process frame on an offscreen page, so the frame
// scrolls itself: per axis, the deepest scrollable under the point, else the frame's viewport.

/** A Runtime.evaluate expression that scrolls the frame at a frame-local point by the wheel delta. */
export function frameWheelScrollExpression(at: Point, deltaX: number, deltaY: number): string {
  const args = JSON.stringify({ x: at.x, y: at.y, dx: deltaX, dy: deltaY })
  return `((a) => {
  const room = (el, s, vertical) => {
    const d = vertical ? a.dy : a.dx
    const overflow = vertical ? s.overflowY : s.overflowX
    if (d === 0 || !/auto|scroll|overlay/.test(overflow)) return false
    const pos = vertical ? el.scrollTop : el.scrollLeft
    const max = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
    return d > 0 ? pos < max - 1 : pos > 0
  }
  const start = document.elementFromPoint(a.x, a.y)
  for (const vertical of [true, false]) {
    const d = vertical ? a.dy : a.dx
    if (d === 0) continue
    let el = start
    while (el && el !== document.documentElement && el !== document.body) {
      if (room(el, getComputedStyle(el), vertical)) break
      el = el.parentElement
    }
    const target = el && el !== document.documentElement && el !== document.body ? el : window
    target.scrollBy(vertical ? { top: d, behavior: 'instant' } : { left: d, behavior: 'instant' })
  }
})(${args})`
}
