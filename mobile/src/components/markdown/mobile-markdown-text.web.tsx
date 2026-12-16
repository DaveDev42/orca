import { createElement, useContext, useMemo, type CSSProperties } from 'react'
import type { TextProps } from 'react-native'
import { MarkdownTextContext } from './mobile-markdown-text-setup'
import { createLinkLongPressGesture } from './links/link-long-press-gesture'

// A link that offers a chooser on long-press is an inline span, so keep the browser's own long-press (text selection, callout, context menu) off it only.
const LONG_PRESS_LINK_STYLE = {
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none'
} as CSSProperties

// The chooser opens under the finger, so the click a touch release synthesizes would land on its backdrop and dismiss it. Swallow that one click.
const RELEASE_CLICK_WINDOW_MS = 700

function swallowReleaseClick(): void {
  const swallow = (event: Event): void => {
    event.stopPropagation()
    event.preventDefault()
    cleanup()
  }
  const timer = setTimeout(() => cleanup(), RELEASE_CLICK_WINDOW_MS)
  function cleanup(): void {
    clearTimeout(timer)
    document.removeEventListener('click', swallow, true)
  }
  document.addEventListener('click', swallow, true)
}

function LongPressMarkdownText(props: TextProps): React.JSX.Element {
  const { TextComponent } = useContext(MarkdownTextContext)
  const { onLongPress, onPress, style } = props
  const gesture = useMemo(
    () =>
      createLinkLongPressGesture(
        () => {
          swallowReleaseClick()
          // Markdown links pass a plain callback; the event argument in TextProps' type is never read.
          ;(onLongPress as (() => void) | undefined)?.()
        },
        {
          set: (callback, delayMs) => setTimeout(callback, delayMs),
          clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
        }
      ),
    [onLongPress]
  )
  // RN Web's Text takes DOM pointer props at runtime; its types do not list them.
  const dom = {
    onPointerDown: (event: { clientX: number; clientY: number }) =>
      gesture.down(event.clientX, event.clientY),
    onPointerMove: (event: { clientX: number; clientY: number }) =>
      gesture.move(event.clientX, event.clientY),
    onPointerUp: () => gesture.cancel(),
    onPointerCancel: () => gesture.cancel(),
    onPointerLeave: () => gesture.cancel(),
    // The message row around a link holds its own long-press (message actions) on these presses; keep it from also claiming this one.
    onMouseDown: (event: Event) => event.stopPropagation(),
    onTouchStart: (event: Event) => event.stopPropagation(),
    onContextMenu: (event: Event) => event.preventDefault()
  }
  return createElement(TextComponent, {
    ...props,
    ...dom,
    style: [style, LONG_PRESS_LINK_STYLE],
    onPress: onPress
      ? (event: unknown) => {
          if (!gesture.consumeTapSuppression()) {
            ;(onPress as (e: unknown) => void)(event)
          }
        }
      : undefined
  } as unknown as TextProps)
}

export function MarkdownText(props: TextProps): React.JSX.Element {
  const { TextComponent } = useContext(MarkdownTextContext)
  return props.onLongPress && props.onPress
    ? createElement(LongPressMarkdownText, props)
    : createElement(TextComponent, props)
}
