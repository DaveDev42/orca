import { useEffect, useEffectEvent, useState, type RefObject } from 'react'
import type { DictationInsertionTarget } from './dictation-insertion-target'

// A dictation that ended on a pause can send what it heard, as the phone does: the place that owns the
// draft and its Send registers here, and the controller asks the one the dictation went into.

type AutoSend = () => void

const autoSends = new WeakMap<Element, AutoSend>()

/** `root` sends its draft when a pause-ended dictation into it, or into a field inside it, asks. */
export function registerDictationAutoSend(root: HTMLElement, send: AutoSend): () => void {
  autoSends.set(root, send)
  return () => {
    if (autoSends.get(root) === send) {
      autoSends.delete(root)
    }
  }
}

/** The element the words went into, or null for a terminal, a page or a code editor, which have no draft to send. */
function targetElement(target: DictationInsertionTarget): Element | null {
  switch (target.kind) {
    case 'composer':
      return target.root
    case 'text':
    case 'contentEditable':
      return target.element
    case 'terminal':
    case 'browser':
    case 'editor':
      return null
  }
}

/** The Send of the innermost registered place around the target, or null when it has none. */
export function findDictationAutoSend(target: DictationInsertionTarget): AutoSend | null {
  for (let node = targetElement(target); node; node = node.parentElement) {
    const send = autoSends.get(node)
    if (send) {
      return send
    }
  }
  return null
}

/**
 * Registers `send` for the box under `root`. The request comes as the words land, before React has rendered
 * them into the draft, so the send runs after the next commit with the newest `send`.
 */
export function useDictationAutoSendTarget(
  root: RefObject<HTMLElement | null>,
  send: () => void
): void {
  const [request, setRequest] = useState(0)
  const sendLatest = useEffectEvent(send)
  useEffect(() => {
    if (request > 0) {
      sendLatest()
    }
  }, [request])
  useEffect(() => {
    const element = root.current
    return element
      ? registerDictationAutoSend(element, () => setRequest((count) => count + 1))
      : undefined
  }, [root])
}
