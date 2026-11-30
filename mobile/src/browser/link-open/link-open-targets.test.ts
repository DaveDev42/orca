import { beforeEach, describe, expect, it, vi } from 'vitest'

const openExternalLink = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../platform/external-links/external-link', () => ({ openExternalLink }))
vi.mock('lucide-react-native', () => ({
  ExternalLink: 'ExternalLink',
  Globe: 'Globe',
  Smartphone: 'Smartphone'
}))

import {
  availableLinkOpenTargets,
  BROWSER_MOBILE_CLIENT_HOST_CAPABILITY,
  LINK_OPEN_TARGETS,
  resolveLinkTap,
  type LinkOpenEnvironment,
  type LinkOpenTarget
} from './link-open-targets'
import { openMobileWebLink } from './mobile-web-link-open'

const openOnHost = vi.fn()
const withHost: LinkOpenEnvironment = { openOnHost, sameMachine: false }
const noHost: LinkOpenEnvironment = { openOnHost: undefined, sameMachine: false }
const ids = (targets: readonly LinkOpenTarget[]) => targets.map((target) => target.id)

beforeEach(() => {
  openOnHost.mockClear()
  openExternalLink.mockClear()
})

describe('availableLinkOpenTargets', () => {
  it('offers host and system for a public link when the host can open it', () => {
    expect(ids(availableLinkOpenTargets('https://example.com', withHost))).toEqual([
      'host',
      'system'
    ])
  })

  it('offers only system for a public link without a host browser', () => {
    expect(ids(availableLinkOpenTargets('https://example.com', noHost))).toEqual(['system'])
  })

  it('hides system for a host-only address while the host can open it', () => {
    expect(ids(availableLinkOpenTargets('http://192.168.1.5:3000', withHost))).toEqual(['host'])
    expect(ids(availableLinkOpenTargets('http://localhost:3000', withHost))).toEqual(['host'])
  })

  it('keeps system for a host-only address when nothing else can open it', () => {
    expect(ids(availableLinkOpenTargets('http://localhost:3000', noHost))).toEqual(['system'])
  })

  it('keeps system for a host-only address when the app is on the same machine', () => {
    const env = { openOnHost, sameMachine: true }
    expect(ids(availableLinkOpenTargets('http://localhost:3000', env))).toEqual(['host', 'system'])
  })

  it('offers nothing for schemes other than http(s)', () => {
    expect(availableLinkOpenTargets('mailto:a@b.c', withHost)).toEqual([])
  })

  it('lists any target passed in', () => {
    const extra: LinkOpenTarget = {
      id: 'extra',
      label: () => 'Extra',
      icon: LINK_OPEN_TARGETS[0]!.icon,
      isAvailable: (url) => url.startsWith('https://'),
      open: vi.fn()
    }
    expect(
      ids(availableLinkOpenTargets('https://a.test', noHost, [...LINK_OPEN_TARGETS, extra]))
    ).toEqual(['system', 'extra'])
    expect(
      ids(availableLinkOpenTargets('http://a.test', noHost, [...LINK_OPEN_TARGETS, extra]))
    ).toEqual(['system'])
  })
})

describe('resolveLinkTap', () => {
  const kind = (url: string, mode: Parameters<typeof resolveLinkTap>[1], env = withHost) => {
    const decision = resolveLinkTap(url, mode, env)
    return decision.kind === 'open' ? `open:${decision.target.id}` : decision.kind
  }

  it('sends host-only addresses to the host whatever the setting says', () => {
    for (const mode of ['ask', 'orca-browser', 'phone-browser'] as const) {
      expect(kind('http://localhost:3000', mode)).toBe('open:host')
      expect(kind('http://10.1.2.3/', mode)).toBe('open:host')
      expect(kind('http://box.local/', mode)).toBe('open:host')
    }
  })

  it("keeps today's setting-driven behaviour for public links", () => {
    expect(kind('https://example.com', 'ask')).toBe('ask')
    expect(kind('https://example.com', 'orca-browser')).toBe('open:host')
    expect(kind('https://example.com', 'phone-browser')).toBe('open:system')
  })

  it('falls back to the system browser when the host cannot open a link', () => {
    expect(kind('https://example.com', 'orca-browser', noHost)).toBe('system')
    // Without a host, a host-only link follows the setting as it did before.
    expect(kind('http://localhost:3000', 'ask', noHost)).toBe('ask')
    expect(kind('http://localhost:3000', 'phone-browser', noHost)).toBe('open:system')
  })

  it('goes straight to the system for non-web schemes', () => {
    expect(kind('mailto:a@b.c', 'ask')).toBe('system')
    expect(kind('tel:123', 'orca-browser')).toBe('system')
  })
})

describe('openMobileWebLink', () => {
  it('opens a loopback link on the host without asking', () => {
    const ask = vi.fn()
    openMobileWebLink('http://localhost:3000', 'ask', openOnHost, ask)
    expect(openOnHost).toHaveBeenCalledWith('http://localhost:3000')
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks for a public link in ask mode', () => {
    const ask = vi.fn()
    openMobileWebLink('https://example.com', 'ask', openOnHost, ask)
    expect(ask).toHaveBeenCalledWith('https://example.com')
    expect(openOnHost).not.toHaveBeenCalled()
    expect(openExternalLink).not.toHaveBeenCalled()
  })

  it('opens a public link in the phone browser when the setting says so', () => {
    openMobileWebLink('https://example.com', 'phone-browser', openOnHost, vi.fn())
    expect(openExternalLink).toHaveBeenCalledWith('https://example.com')
  })
})

describe('device-proxied target', () => {
  const ready: LinkOpenEnvironment = {
    openOnHost,
    sameMachine: false,
    hostCapabilities: [BROWSER_MOBILE_CLIENT_HOST_CAPABILITY],
    openOnDeviceProxied: vi.fn()
  }

  it("stays hidden with today's environments", () => {
    expect(ids(availableLinkOpenTargets('https://example.com', withHost))).not.toContain(
      'device-proxied'
    )
  })

  it('shows once the host advertises the capability and the phone can open it', () => {
    expect(ids(availableLinkOpenTargets('https://example.com', ready))).toEqual([
      'host',
      'device-proxied',
      'system'
    ])
  })

  it('hides in an environment that pins its browser identity', () => {
    const pinned = { ...ready, hostPinsBrowserIdentity: true }
    expect(ids(availableLinkOpenTargets('https://example.com', pinned))).not.toContain(
      'device-proxied'
    )
  })
})
