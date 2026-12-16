import { describe, expect, it, vi } from 'vitest'

vi.mock('../../platform/external-links/external-link', () => ({
  openExternalLink: vi.fn(async () => true)
}))
vi.mock('lucide-react-native', () => ({ ExternalLink: 'ExternalLink', Globe: 'Globe' }))

import {
  availableLinkOpenTargets,
  resolveLinkTap,
  type LinkOpenEnvironment
} from './link-open-targets'

const withHost: LinkOpenEnvironment = { openOnHost: vi.fn() }
const noHost: LinkOpenEnvironment = { openOnHost: undefined }
const ids = (url: string, env: LinkOpenEnvironment) =>
  availableLinkOpenTargets(url, env).map((target) => target.id)
const tap = (url: string, mode: Parameters<typeof resolveLinkTap>[1], env = withHost) => {
  const decision = resolveLinkTap(url, mode, env)
  return decision.kind === 'open' ? `open:${decision.target.id}` : decision.kind
}

describe('availableLinkOpenTargets', () => {
  it('lists host and system for a public link, only system without a host browser', () => {
    expect(ids('https://example.com', withHost)).toEqual(['host', 'system'])
    expect(ids('https://example.com', noHost)).toEqual(['system'])
  })

  it('hides system for a host-only address only while the host can open it', () => {
    expect(ids('http://192.168.1.5:3000', withHost)).toEqual(['host'])
    expect(ids('http://192.168.1.5:3000', noHost)).toEqual(['system'])
  })

  it('offers nothing for schemes other than http(s)', () => {
    expect(ids('mailto:a@b.c', withHost)).toEqual([])
  })
})

describe('resolveLinkTap', () => {
  it('sends host-only addresses to the host whatever the setting says', () => {
    for (const mode of ['ask', 'orca-browser', 'phone-browser'] as const) {
      expect(tap('http://localhost:3000', mode)).toBe('open:host')
      expect(tap('http://10.1.2.3/', mode)).toBe('open:host')
    }
  })

  it('follows the setting for public links', () => {
    expect(tap('https://example.com', 'ask')).toBe('ask')
    expect(tap('https://example.com', 'orca-browser')).toBe('open:host')
    expect(tap('https://example.com', 'phone-browser')).toBe('open:system')
    expect(tap('https://example.com', 'orca-browser', noHost)).toBe('system')
  })

  it('follows the setting for host-only addresses when no host browser can open them', () => {
    expect(tap('http://localhost:3000', 'ask', noHost)).toBe('ask')
  })
})
