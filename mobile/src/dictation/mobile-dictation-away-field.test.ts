import { expect, it, vi } from 'vitest'

vi.mock('../drafts/durable-draft-fields', () => ({
  persistDurableDraftFields: vi.fn(),
  loadDurableDraftFields: vi.fn(),
  updateDurableDraftField: vi.fn()
}))

import { readMobileNativeChatDraftText } from '../session/native-chat/composer/drafts/mobile-native-chat-draft-store'
import { insertMobileDictationAway } from './mobile-dictation-away-insert'

const insert = (scope: string): Promise<boolean> =>
  insertMobileDictationAway(
    { client: null, hostId: 'h', target: { field: 'chat', scope, question: null } },
    'spoken words'
  )

// False sends the words to the clipboard; true would report a draft that nothing on screen reads.
it.each(['field-dictation:r1', 'native-chat-ask:r2:q0'])(
  'does not report %s as filled once its field is gone',
  async (scope) => {
    expect(await insert(scope)).toBe(false)
    expect(readMobileNativeChatDraftText(scope)).toBe('')
  }
)

it('still puts a chat dictation in its draft', async () => {
  expect(await insert('h\0w\0tab')).toBe(true)
  expect(readMobileNativeChatDraftText('h\0w\0tab')).toBe('spoken words')
})
