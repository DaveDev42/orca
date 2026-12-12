import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'

const openExternalLink = vi.hoisted(() => vi.fn(async () => true))
const writeText = vi.hoisted(() => vi.fn(async () => undefined))
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
const sheet = vi.hoisted(() => ({ actions: [] as ActionSheetAction[], title: '' as unknown }))

vi.mock('../../platform/external-links/external-link', () => ({ openExternalLink }))
vi.mock('lucide-react-native', () => ({
  Copy: 'Copy',
  ExternalLink: 'ExternalLink',
  Globe: 'Globe'
}))
vi.mock('../../platform/clipboard/clipboard', () => ({ useClipboardWriter: () => ({ writeText }) }))
vi.mock('../../platform/haptics/haptics', () => ({
  triggerSuccess: vi.fn(),
  triggerError: vi.fn()
}))
vi.mock('../../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../../components/sheets/ActionSheetModal', () => ({
  ActionSheetModal: (props: { actions: ActionSheetAction[]; title: unknown }) => {
    sheet.actions = props.actions
    sheet.title = props.title
    return null
  }
}))

import { MobileLinkActionSheet } from './MobileLinkActionSheet'

let renderer: ReactTestRenderer | null = null
beforeEach(() => {
  openExternalLink.mockClear()
  writeText.mockClear()
})
afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
})

function show(url: string, openInOrca?: (url: string) => void) {
  act(() => {
    renderer = create(<MobileLinkActionSheet url={url} onClose={vi.fn()} openInOrca={openInOrca} />)
  })
  return sheet.actions
}

it('lists host, system and copy for a public link, and opens each where it says', () => {
  const openInOrca = vi.fn()
  const actions = show('https://example.com/a', openInOrca)
  expect(actions.map((action) => action.label)).toEqual([
    'Open in Orca browser',
    'Open in system browser',
    'Copy link'
  ])
  actions[0]!.onPress()
  expect(openInOrca).toHaveBeenCalledWith('https://example.com/a')
  actions[1]!.onPress()
  expect(openExternalLink).toHaveBeenCalledWith('https://example.com/a')
})

it('hides the system browser for a host-only address while the host can open it', () => {
  const actions = show('http://192.168.1.5:3000', vi.fn())
  expect(actions.map((action) => action.label)).toEqual(['Open in Orca browser', 'Copy link'])
})

it('copies the link', () => {
  const actions = show('https://example.com/a')
  expect(actions.map((action) => action.label)).toEqual(['Open in system browser', 'Copy link'])
  actions[1]!.onPress()
  expect(writeText).toHaveBeenCalledWith('https://example.com/a')
})
