import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import {
  captureMobileNativeChatTextDestination,
  focusMobileNativeChatTextDestination,
  isMobileNativeChatAskScope
} from '../../composer/drafts/mobile-native-chat-text-destinations'
import { MobileQueuedMessageComposerContext } from '../queued-messages/mobile-queued-message-composer-context'
import { MobileNativeChatAsk } from './MobileNativeChatAsk'
import { useMobileNativeChatSessionAskDictation } from './mobile-native-chat-ask-mic'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
}))
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Keyboard: { dismiss: () => {} },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  Linking: { openURL: () => Promise.resolve() },
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios }
}))
vi.mock('../../../../components/motion/ControlSwap', () => ({
  ControlSwap: ({ children }: { children?: unknown }) => children,
  SwapFace: ({ children }: { children?: unknown }) => children
}))
vi.mock('lucide-react-native', () => ({
  Check: 'Check',
  ChevronDown: 'ChevronDown',
  MessageCircleQuestion: 'MessageCircleQuestion',
  X: 'X'
}))
vi.mock('../../transcript/message-content/MobileNativeChatQuestionText', () => ({
  MobileNativeChatQuestionText: 'Text'
}))
vi.mock('../../../../components/composer-input/MessageBox', () => ({ MessageBox: 'MessageBox' }))
vi.mock('../session-options/MobileNativeChatOptionPreviewSheet', () => ({
  MobileNativeChatOptionPreviewSheet: 'OptionPreviewSheet'
}))
vi.mock('../../composer/dictation/MobileNativeChatComposerMic', () => ({
  MobileNativeChatComposerMic: 'Mic'
}))
vi.mock('../../composer/dictation/MobileNativeChatDictationLeading', () => ({
  MobileNativeChatDictationLeading: 'DictationLeading'
}))

// The card waits for the frame that draws it before it takes an answer.
vi.stubGlobal('requestAnimationFrame', () => 0)
vi.stubGlobal('cancelAnimationFrame', () => {})

let tree: ReactTestRenderer

// A card in a session, as MobileNativeChatPromptCard renders it.
function SessionAsk(): React.JSX.Element {
  return createElement(MobileNativeChatAsk, {
    prompt: { questions: [{ question: 'Why?', header: 'Why', multiSelect: false, options: [] }] },
    onAnswer: async () => true,
    dictation: useMobileNativeChatSessionAskDictation()
  })
}

const sessionMic = {
  agent: null,
  phoneAttachments: false,
  structured: null,
  filePaths: [],
  onNeedFiles: undefined,
  onError: () => {},
  onMicPress: () => {},
  micActive: false,
  micStarting: false,
  micProcessing: false,
  dictationMode: undefined,
  onMicPressIn: () => {},
  onMicPressOut: () => {}
}

afterEach(() => {
  act(() => tree.unmount())
})

it('lands dictated words in the Other field, not the composer', () => {
  act(() => {
    tree = create(
      createElement(
        MobileQueuedMessageComposerContext.Provider,
        { value: sessionMic },
        createElement(SessionAsk)
      )
    )
  })
  const field = () => tree.root.find((node: { type: unknown }) => node.type === 'MessageBox')
  // The field wires its own mic, so the box draws none of its own.
  expect(field().props.dictation).toBe(false)

  // The mic claims its target scope when it starts from an unfocused field.
  const scope: string = field().props.trailing.props.targetScope
  expect(isMobileNativeChatAskScope(scope)).toBe(true)
  focusMobileNativeChatTextDestination(scope)
  const destination = captureMobileNativeChatTextDestination()
  expect(destination?.scope).toBe(scope)
  act(() => {
    destination?.insert('because it is faster')
  })
  expect(field().props.value).toBe('because it is faster')
})
