import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
  settings: { openLinksInApp: false } as Record<string, unknown>,
  setActiveWorktree: vi.fn()
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => state, subscribe: () => () => {} }
}))
vi.mock('./browser-link-reveal', () => ({
  captureBrowserLinkReveal: () => ({ canReveal: () => true, dispose: () => {} })
}))
vi.mock('./http-link-localhost-route', () => ({
  isRemoteLoopbackHttpLink: () => false,
  localhostLabelRouteForHttpLink: () => null,
  openLabeledLocalhostLink: vi.fn(),
  openOwnedSystemHttpLink: vi.fn()
}))

const { buildHttpLinkActions, httpLinkActionDestinationsFor, openRoutedHttpLink } =
  await import('./http-link-destinations')
const { registerHttpLinkStoreAccessor, registerWorkspaceHttpLinkBrowserOpener, openOwnedHttpLink } =
  await import('./http-link-routing')

const REMOTE = { kind: 'runtime', runtimeEnvironmentId: 'env-1' } as const
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
const t = ((_key: string, fallback: string) => fallback) as never

describe('buildHttpLinkActions with a placement choice', () => {
  it('offers system, this device and remote streaming for a remote owner, system first by default', () => {
    const open = vi.fn()
    const destinations = httpLinkActionDestinationsFor(
      { openLinksInApp: false },
      REMOTE,
      true,
      'https://example.com',
      'wt',
      ['server', 'client']
    )
    const actions = buildHttpLinkActions(destinations, open, undefined, t)
    expect(actions.primary.label).toBe('System Browser')
    expect(actions.alternate?.label).toBe('Orca Browser (Remote streaming)')
    expect(actions.secondaryActions?.map((a) => a.label)).toEqual(['Orca Browser (This device)'])
    void actions.primary.run()
    void actions.alternate?.run()
    void actions.secondaryActions?.[0].run()
    expect(open.mock.calls).toEqual([['system'], ['orca', 'server'], ['orca', 'client']])
  })

  it('leads with the Orca rows, default placement first, when links open in Orca', () => {
    const destinations = httpLinkActionDestinationsFor(
      { openLinksInApp: true },
      REMOTE,
      true,
      'https://example.com',
      'wt',
      ['client', 'server']
    )
    const actions = buildHttpLinkActions(destinations, vi.fn(), undefined, t)
    expect(actions.primary.label).toBe('Orca Browser (This device)')
    expect(actions.alternate?.label).toBe('System Browser')
    expect(actions.secondaryActions?.map((a) => a.label)).toEqual([
      'Orca Browser (Remote streaming)'
    ])
  })

  it('keeps a single unchanged Orca row for a local owner, even if placements are passed', () => {
    const destinations = httpLinkActionDestinationsFor(
      { openLinksInApp: false },
      { kind: 'local' },
      false,
      undefined,
      undefined,
      ['client', 'server']
    )
    expect(destinations).toEqual({ primary: 'system', alternate: 'orca' })
    const open = vi.fn()
    const actions = buildHttpLinkActions(destinations, open, undefined, t)
    expect(actions.primary.label).toBe('System Browser')
    expect(actions.alternate?.label).toBe('Orca Browser')
    expect(actions.secondaryActions).toBeUndefined()
    void actions.alternate?.run()
    expect(open).toHaveBeenCalledWith('orca')
  })

  it('keeps a single Orca row when the runtime offers no placement choice', () => {
    const destinations = httpLinkActionDestinationsFor(
      { openLinksInApp: false },
      REMOTE,
      true,
      undefined,
      undefined,
      undefined
    )
    const actions = buildHttpLinkActions(destinations, vi.fn(), undefined, t)
    expect(actions.alternate?.label).toBe('Orca Browser')
    expect(actions.secondaryActions).toBeUndefined()
  })

  it('offers only the system browser when the owner cannot open Orca', () => {
    const destinations = httpLinkActionDestinationsFor(
      { openLinksInApp: false },
      REMOTE,
      false,
      undefined,
      undefined,
      ['server', 'client']
    )
    expect(destinations).toEqual({ primary: 'system' })
  })
})

describe('placement forwarding', () => {
  const opener = vi.fn(async (_request: unknown) => null)
  beforeEach(() => {
    opener.mockClear()
    state.settings = { openLinksInApp: false }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    registerHttpLinkStoreAccessor(() => state as never)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
    registerWorkspaceHttpLinkBrowserOpener(opener as never)
  })

  it('passes an explicit placement to the browser tab opener', () => {
    openOwnedHttpLink('https://example.com', {
      worktreeId: 'wt',
      allowRemoteInApp: true,
      forceInApp: true,
      sourceOwner: REMOTE,
      placementPreference: 'client'
    })
    expect(opener).toHaveBeenCalledWith(
      expect.objectContaining({
        placementPreference: 'client',
        expectedRuntimeEnvironmentId: 'env-1'
      })
    )
  })

  it('leaves placement out when none was chosen', () => {
    openOwnedHttpLink('https://example.com', {
      worktreeId: 'wt',
      allowRemoteInApp: true,
      forceInApp: true,
      sourceOwner: REMOTE
    })
    expect(opener.mock.calls[0][0]).not.toHaveProperty('placementPreference')
  })

  it('carries forcePlacement from a routed link to the opener', () => {
    openRoutedHttpLink('https://example.com', {
      worktreeId: 'wt',
      sourceOwner: REMOTE,
      forceDestination: 'orca',
      forcePlacement: 'server'
    })
    expect(opener).toHaveBeenCalledWith(expect.objectContaining({ placementPreference: 'server' }))
  })
})
