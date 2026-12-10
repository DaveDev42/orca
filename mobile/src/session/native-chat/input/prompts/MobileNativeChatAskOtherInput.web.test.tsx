// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '../../../../i18n/mobile-i18n'

vi.mock('react-native', () => vi.importActual('react-native-web'))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
}))
vi.mock('../../../../components/motion/ControlSwap', () => ({
  ControlSwap: ({ children }: { children?: unknown }) => children,
  SwapFace: ({ children }: { children?: unknown }) => children
}))
vi.mock('lucide-react-native', () => {
  const Icon = () => null
  return { Check: Icon, ChevronDown: Icon, MessageCircleQuestion: Icon, X: Icon }
})
vi.mock('../../../../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => translate
}))
vi.mock('../../transcript/message-content/MobileNativeChatQuestionText', () => ({
  MobileNativeChatQuestionText: () => null
}))
vi.mock('../session-options/MobileNativeChatOptionPreviewSheet', () => ({
  MobileNativeChatOptionPreviewSheet: () => null
}))
vi.mock('../../composer/dictation/MobileNativeChatComposerMic', () => ({
  MobileNativeChatComposerMic: () => null
}))
vi.mock('../../composer/dictation/MobileNativeChatDictationLeading', () => ({
  MobileNativeChatDictationLeading: () => null
}))
vi.mock('../../../../platform/haptics/haptics', () => ({
  triggerSelection: () => {},
  triggerMediumImpact: () => {}
}))
// The page build resolves the .web hook and the iPad's Cmd chord; the Node run reads the native files.
vi.mock('./use-ask-other-submit-chord', () => vi.importActual('./use-ask-other-submit-chord.web'))
vi.mock('../../../../platform/keyboard/primary-modifier-key', () => ({
  primaryModifierKey: () => 'Meta'
}))

import { SECOND_TAP_MS } from '../../../../components/motion/sheet-motion-values'
import { MobileNativeChatAsk } from './MobileNativeChatAsk'

type Answer = Parameters<React.ComponentProps<typeof MobileNativeChatAsk>['onAnswer']>[0]

describe('ask card Other field on a hardware keyboard', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.useFakeTimers()
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  function renderTypedAsk(onAnswer: (selections: Answer) => Promise<boolean>): HTMLElement {
    act(() => {
      root.render(
        <MobileNativeChatAsk
          prompt={{
            questions: [{ question: 'Why?', header: 'Why', multiSelect: false, options: [] }]
          }}
          onAnswer={onAnswer}
          autoFocus={false}
        />
      )
    })
    const field = container.querySelector<HTMLTextAreaElement>('textarea')!
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setValue.call(field, 'because it is faster')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    return field
  }

  function press(field: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 13,
      bubbles: true,
      cancelable: true,
      ...init
    })
    act(() => {
      field.dispatchEvent(event)
    })
    return event
  }

  it('sends the typed answer on Cmd+Enter, as Send does', async () => {
    const answers: Answer[] = []
    const field = renderTypedAsk(async (selections) => {
      answers.push(selections)
      return true
    })
    // A card takes an answer only once it has been up long enough to be read.
    act(() => {
      vi.advanceTimersByTime(SECOND_TAP_MS + 50)
    })
    const event = press(field, { metaKey: true })
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    expect(JSON.stringify(answers[0])).toContain('because it is faster')
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves plain Enter, Shift+Enter and a held chord to the field', async () => {
    const answers: Answer[] = []
    const field = renderTypedAsk(async (selections) => {
      answers.push(selections)
      return true
    })
    expect(press(field, {}).defaultPrevented).toBe(false)
    expect(press(field, { shiftKey: true }).defaultPrevented).toBe(false)
    expect(press(field, { metaKey: true, repeat: true }).defaultPrevented).toBe(true)
    expect(press(field, { ctrlKey: true }).defaultPrevented).toBe(false)
    await act(async () => {})
    expect(answers).toHaveLength(0)
  })

  it('leaves a chord that confirms an open composition to the IME', async () => {
    const answers: Answer[] = []
    const field = renderTypedAsk(async (selections) => {
      answers.push(selections)
      return true
    })
    expect(press(field, { metaKey: true, keyCode: 229 }).defaultPrevented).toBe(false)
    await act(async () => {})
    expect(answers).toHaveLength(0)
  })
})
