import { expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Text: 'Text',
  StyleSheet: { create: (x: unknown) => x },
  Platform: { OS: 'ios' }
}))

import { markdownHrefLongPress } from './mobile-markdown-inline'

it('offers a chooser for web links only when the screen provides one', () => {
  const onLongPressLink = vi.fn()
  markdownHrefLongPress('https://example.com/a', { onLongPressLink })?.()
  expect(onLongPressLink).toHaveBeenCalledWith('https://example.com/a')
  expect(markdownHrefLongPress('https://example.com/a', {})).toBeUndefined()
})

it('offers none for mail links', () => {
  expect(markdownHrefLongPress('mailto:a@b.c', { onLongPressLink: vi.fn() })).toBeUndefined()
})
