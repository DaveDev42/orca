import { createElement } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { documentQueryClient } from '../../test-support/rpc-recording/react-mounting/hook-mount'
import type { BotItemQuestionShape } from '../../../../src/shared/bots/bot-item-ask'
import { makeTestBotItem } from '../../../../src/shared/bots/bot-item.test-fixture'
import { useMobileBotItemAskSlot } from './MobileBotItemAskCard'
import { MobileScreenMicContext } from '../../dictation/field/mobile-screen-mic-context'
import {
  captureMobileNativeChatTextDestination,
  isMobileNativeChatAskScope,
  type MobileNativeChatTextDestination
} from '../../session/native-chat/composer/drafts/mobile-native-chat-text-destinations'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
}))
vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  ActivityIndicator: 'ActivityIndicator',
  Keyboard: { dismiss: () => {} },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  Linking: { openURL: () => Promise.resolve() },
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios }
}))
vi.mock('lucide-react-native', () => ({
  Check: 'Check',
  ChevronDown: 'ChevronDown',
  MessageCircleQuestion: 'MessageCircleQuestion',
  X: 'X'
}))
vi.mock(
  '../../session/native-chat/transcript/message-content/MobileNativeChatQuestionText',
  async () => {
    const React = await import('react')
    return {
      MobileNativeChatQuestionText: ({ content }: { content: string }) =>
        React.createElement('Text', null, content)
    }
  }
)
vi.mock('../../components/composer-input/MessageBox', () => ({ MessageBox: 'MessageBox' }))
vi.mock('../../session/native-chat/composer/dictation/MobileNativeChatComposerMic', () => ({
  MobileNativeChatComposerMic: 'Mic'
}))
vi.mock(
  '../../session/native-chat/input/session-options/MobileNativeChatOptionPreviewSheet',
  () => ({
    MobileNativeChatOptionPreviewSheet: 'OptionPreviewSheet'
  })
)

let tree: ReactTestRenderer | null = null
let queries: ReturnType<typeof documentQueryClient> | null = null

afterEach(async () => {
  if (tree) {
    const shown = tree
    act(() => shown.unmount())
    tree = null
  }
  await queries?.end()
  queries = null
})

const reply = (label: string) => ({ label, recommended: false })
const shape: BotItemQuestionShape = {
  body: '',
  decisions: [{ question: 'Which branch?', replies: [reply('main'), reply('release')] }]
}
const ask = { askId: 'e1', shape, open: [0] }

function Card() {
  return useMobileBotItemAskSlot({
    itemKey: 'host\0bot\0item-mic',
    ask,
    online: true,
    replying: false,
    host: { item: makeTestBotItem(1, { status: 'needs_you', waitingAsk: 'e1' }), events: [] },
    send: () => {}
  }).card
}

// The page's dictation as a bot item page gets it: its start reads where the words go.
function screenMic(onStart: (target: MobileNativeChatTextDestination | undefined) => void) {
  return {
    onMicPress: () => onStart(captureMobileNativeChatTextDestination()),
    micActive: false,
    micStarting: false,
    micProcessing: false,
    dictationMode: 'toggle',
    onMicPressIn: () => {},
    onMicPressOut: () => {}
  }
}

function open(mic: ReturnType<typeof screenMic> | null): void {
  const client = documentQueryClient()
  queries = client
  const card = createElement(Card)
  act(() => {
    tree = create(
      client.wrap(mic ? createElement(MobileScreenMicContext.Provider, { value: mic }, card) : card)
    )
  })
  const row = tree!.root.find((node) => node.props.label === 'Other…')
  act(() => row.props.onPress())
}

const otherInput = (): ReactTestInstance =>
  tree!.root.findAll((node: { type: unknown }) => node.type === 'MessageBox')[0]!

it('draws the page’s mic in a bot item question’s Other field', () => {
  open(screenMic(() => {}))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
  expect((otherInput().props.trailing as { type: unknown }).type).toBe('Mic')
})

it('lands what was said in the Other field, and gives the target back once started', () => {
  let target: MobileNativeChatTextDestination | undefined
  open(
    screenMic((captured) => {
      target = captured
    })
  )
  act(() => otherInput().props.trailing.props.onMicPress())
  expect(target?.scope !== undefined && isMobileNativeChatAskScope(target.scope!)).toBe(true)
  // Another mic pressed later does not reach this field.
  expect(captureMobileNativeChatTextDestination()).toBeUndefined()
  act(() => {
    target?.insert('use the hotfix branch')
  })
  expect(otherInput().props.value).toBe('use the hotfix branch')
})

it('has no mic where the page has no dictation', () => {
  open(null)
  expect(otherInput().props.trailing).toBeUndefined()
})
