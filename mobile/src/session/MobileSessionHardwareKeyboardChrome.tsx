import { useEffect, useReducer, useRef } from 'react'
import { Platform, Text, View } from 'react-native'
import { hardwareKeyboardDiagnostics } from '../platform/keyboard/hardware-keyboard'
import {
  isKeyboardTraceEnabled,
  readKeyboardTrace,
  traceKeyboard
} from '../platform/keyboard/keyboard-trace'
import {
  useKeyboardReadoutOpen,
  useLiveInputPreedit
} from '../platform/keyboard/keyboard-input-view-state'
import type { MobileSessionGroups } from './mobile-session-groups'

/**
 * What the dock shows instead of its input bar while a hardware keyboard types: the input method's
 * marked text (the hidden field would otherwise keep a Korean syllable out of sight until it
 * commits), and, on Cmd+Ctrl+Option+K, a readout of the keyboard mode and the layout it produced.
 */

// The iPadOS shortcut bar, or its floating pill, is at most about this tall; a taller reading
// under a hardware keyboard is a frame that is mostly off screen.
export const HARDWARE_KEYBOARD_BAR_MAX_HEIGHT = 90

/** The room a hardware keyboard's shortcut bar takes below the dock, reserved in layout. */
export function hardwareKeyboardBarReserve(occlusion: number): number {
  return Math.max(0, Math.min(occlusion, HARDWARE_KEYBOARD_BAR_MAX_HEIGHT))
}

export type HardwareKeyboardLayoutController = Pick<
  MobileSessionGroups,
  'tabState' | 'terminalState' | 'panes' | 'screenLayout'
>

type Rect = readonly [number, number, number, number]

function rectOf(element: Element | null | undefined): Rect | null {
  if (!element) {
    return null
  }
  const r = element.getBoundingClientRect()
  return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
}

/** Page geometry for the trace: no text, only rects, offsets and the element over row 1. */
function pageGeometry(): Record<string, unknown> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return {}
  }
  const viewport = window.visualViewport
  const hosts = Array.from(document.querySelectorAll('.orca-terminal-document-host')).filter(
    (host) => host.getBoundingClientRect().height > 0
  )
  const host = hosts[0]
  const hostRect = rectOf(host)
  const xterm = host?.querySelector('.xterm')
  let coveredTopPx: number | null = null
  let cover: string | null = null
  if (host && hostRect) {
    // Walk down from the terminal's top edge until the terminal itself is the element hit.
    const x = hostRect[0] + hostRect[2] / 2
    for (let dy = 0; dy <= 240; dy += 4) {
      const hit = document.elementFromPoint(x, Math.max(0, hostRect[1]) + dy)
      if (hit && host.contains(hit)) {
        coveredTopPx = dy + Math.max(0, -hostRect[1])
        break
      }
      if (dy === 0 && hit) {
        const coverRect = rectOf(hit)
        cover = `${hit.tagName.toLowerCase()}@${coverRect?.join(',') ?? ''}`
      }
    }
  }
  return {
    win: [window.innerWidth, window.innerHeight],
    vv: viewport
      ? [
          Math.round(viewport.width),
          Math.round(viewport.height),
          Math.round(viewport.offsetTop),
          Math.round(viewport.pageTop)
        ]
      : null,
    scroll: Math.round(document.scrollingElement?.scrollTop ?? 0),
    hosts: hosts.length,
    host: hostRect,
    xterm: rectOf(xterm),
    coveredTopPx,
    cover
  }
}

function sessionLayout(
  controller: HardwareKeyboardLayoutController,
  layout: KeyboardLayoutReading
): Record<string, unknown> {
  const handle = controller.tabState.activeHandle
  const metrics = handle ? controller.terminalState.terminalKeyboardMetrics?.get(handle) : undefined
  const frame =
    (handle
      ? controller.panes.getTerminalPaneViewport?.(handle)?.terminalFrameRef?.current
      : null) ?? controller.panes.terminalFrameRef?.current
  const { insets } = controller.screenLayout
  return {
    hw: layout.hardwareKeyboard,
    compact: layout.compact,
    occlusion: Math.round(layout.occlusion),
    lift: Math.round(layout.keyboardLift),
    reserve: Math.round(layout.reserve),
    insets: [insets.top, insets.right, insets.bottom, insets.left].map(Math.round),
    frame: frame ? [Math.round(frame.width), Math.round(frame.height)] : null,
    rows: metrics?.rows ?? null,
    pitch: metrics?.rowPitch === undefined ? null : Math.round(metrics.rowPitch * 10) / 10,
    drawnH: metrics?.rowPitch === undefined ? null : Math.round(metrics.rows * metrics.rowPitch),
    alt: metrics?.altScreen ?? null,
    cursorY: metrics?.cursorY ?? null,
    ...pageGeometry()
  }
}

export type KeyboardLayoutReading = {
  readonly hardwareKeyboard: boolean
  readonly compact: boolean
  readonly occlusion: number
  readonly keyboardLift: number
  readonly reserve: number
}

/** Traces the dock's keyboard layout whenever it moves, a frame after it lands. */
export function useKeyboardLayoutTrace(
  controller: HardwareKeyboardLayoutController,
  layout: KeyboardLayoutReading
): void {
  const { hardwareKeyboard, compact, occlusion, keyboardLift, reserve } = layout
  const handle = controller.tabState.activeHandle
  const metrics = handle ? controller.terminalState.terminalKeyboardMetrics?.get(handle) : undefined
  const rows = metrics?.rows
  const altScreen = metrics?.altScreen
  // Read at trace time: the controller object changes every render, the readings below are the keys.
  const latest = useRef({ controller, layout })
  useEffect(() => {
    latest.current = { controller, layout }
  })
  useEffect(() => {
    const read = (): void => {
      try {
        traceKeyboard('layout', sessionLayout(latest.current.controller, latest.current.layout))
      } catch {
        // The trace is best effort; a half-mounted session has nothing to measure yet.
      }
    }
    if (!isKeyboardTraceEnabled()) {
      return
    }
    // Held, so a cleanup after the global went away (a torn-down test window) still runs.
    const raf = globalThis.requestAnimationFrame
    const caf = globalThis.cancelAnimationFrame
    if (typeof raf !== 'function' || typeof caf !== 'function') {
      read()
      return
    }
    const frame = raf(() => raf(read))
    return () => caf(frame)
  }, [hardwareKeyboard, compact, occlusion, keyboardLift, reserve, handle, rows, altScreen])
}

/** The composing syllable, where the hidden field cannot show it. */
export function HardwareKeyboardPreeditChip({ bottom }: { bottom: number }) {
  const preedit = useLiveInputPreedit()
  if (preedit.length === 0) {
    return null
  }
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 12,
        bottom: bottom + 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: 'rgba(40, 40, 48, 0.92)'
      }}
    >
      <Text style={{ color: '#ffffff', fontSize: 16, textDecorationLine: 'underline' }}>
        {preedit}
      </Text>
    </View>
  )
}

/** Cmd+Ctrl+Option+K: mode, evidence and layout, refreshed twice a second while open. */
export function HardwareKeyboardReadout({
  controller,
  layout
}: {
  controller: HardwareKeyboardLayoutController
  layout: KeyboardLayoutReading
}) {
  const open = useKeyboardReadoutOpen()
  const [, refresh] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (!open) {
      return
    }
    const timer = setInterval(refresh, 500)
    return () => clearInterval(timer)
  }, [open])
  if (!open) {
    return null
  }
  const diagnostics = hardwareKeyboardDiagnostics()
  const trace = readKeyboardTrace(0, 0)
  const lastKey = trace.lines.findLast((line) => line.text.startsWith('{"e":"keydown"'))
  const text = [
    `mode ${diagnostics.attached ? 'HARDWARE' : 'soft'}  why ${diagnostics.lastReason}`,
    `native ${String(diagnostics.native)}  typed ${String(diagnostics.typed)}  threshold ${diagnostics.threshold}`,
    `lastPhysicalKey ${diagnostics.lastPhysicalKeyAgoMs ?? '-'} ms ago  occlusion ${diagnostics.softKeyboardHeight}`,
    `last ${lastKey?.text ?? '-'}`,
    `layout ${JSON.stringify(sessionLayout(controller, layout))}`,
    `trace ${trace.boot} #${trace.lastStep}`
  ].join('\n')
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: '100%',
        marginBottom: 8,
        padding: 8,
        borderRadius: 8,
        backgroundColor: 'rgba(0, 0, 0, 0.85)'
      }}
    >
      <Text style={{ color: '#9ef0a0', fontSize: 11, fontFamily: 'Menlo' }}>{text}</Text>
    </View>
  )
}
