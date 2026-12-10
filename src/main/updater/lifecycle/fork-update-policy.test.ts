import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomaticUpdateMode } from '#shared/updater/automatic-update-mode'
import { UpdaterSetup } from './updater-setup'
import { getForkUpdatePolicy, isForkReleaseVersion } from '../fork-update-source'
import { compareVersions, isPrereleaseVersion } from '../releases/updater-fallback'
import { releaseSelectionPolicy } from '../releases/updater-release-policy'
import type * as ReleaseReadiness from '../releases/updater-release-readiness'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'

const FORK_VERSION = '1.4.304-dave.1'

const {
  autoUpdater,
  nativeUpdater,
  appState,
  fetchReleaseFeedTags,
  fetchNewerReleaseTags,
  releaseListFetch
} = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn<() => Promise<unknown>>(),
      downloadUpdate: vi.fn(async () => []),
      quitAndInstall: vi.fn(),
      autoInstallOnAppQuit: false
    }),
    nativeUpdater: new EventEmitter(),
    appState: { version: '1.4.304-dave.1' },
    fetchReleaseFeedTags: vi.fn(),
    releaseListFetch: vi.fn(async (_url: string) => Response.json([])),
    // null = use the real feed selection (driven by fetchReleaseFeedTags).
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    fetchNewerReleaseTags: { override: null as null | (() => Promise<unknown>) }
  }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), {
      isPackaged: true,
      getVersion: () => appState.version
    }),
    autoUpdater: nativeUpdater,
    powerMonitor: new EventEmitter(),
    net: { fetch: vi.fn(), request: vi.fn() }
  }
})
vi.mock('./electron-updater-proxy-session')
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: async () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-release-feed-fetch', () => ({ fetchReleaseFeedTags }))
vi.mock('../releases/updater-release-readiness', async (original) => ({
  ...(await original<typeof ReleaseReadiness>()),
  getPlatformManifestStatus: async () => ({ readiness: 'ready', daemonProtocolVersion: null })
}))
vi.mock('../releases/updater-prerelease-feed', async (original) => {
  const real = await original<typeof PrereleaseFeed>()
  return {
    ...real,
    fetchNewerReleaseTagsWithReadiness: (
      ...args: Parameters<typeof real.fetchNewerReleaseTagsWithReadiness>
    ) =>
      fetchNewerReleaseTags.override
        ? fetchNewerReleaseTags.override()
        : real.fetchNewerReleaseTagsWithReadiness(...args)
  }
})
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: releaseListFetch })
}))
vi.mock('../releases/updater-release-api-token', () => ({
  resolveReleaseApiToken: async () => null,
  rejectReleaseApiToken: vi.fn()
}))
vi.mock('../releases/updater-latest-stable-release', () => ({
  // The fork has no stable release; a fork build must never need this fallback.
  fetchLatestStableReleaseTag: vi.fn(async () => ({ tag: null }))
}))
vi.mock('./automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../../window/renderer-relays/native-unload-coordinator', () => ({
  prepareRendererForUpdate: async () => () => {}
}))
vi.mock('./serve-supervisor-install-park', () => ({
  commitServeSupervisorPark: async () => {},
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../../cli/appimage/appimage-copy-pre-extraction', () => ({
  preExtractDownloadedAppImageUpdate: async () => false
}))

function feed(...tags: string[]): { tag: string; version: string; releasedAt: number }[] {
  return tags
    .map((tag) => ({ tag, version: tag.replace(/^v/, ''), releasedAt: Date.now() - 60_000 }))
    .sort((left, right) => compareVersions(right.version, left.version))
}

describe('fork release versions', () => {
  it('recognizes only 1.4.N-dave.k as fork releases', () => {
    expect(isForkReleaseVersion('1.4.304-dave.2')).toBe(true)
    expect(isForkReleaseVersion('v1.4.304-dave.12')).toBe(true)
    expect(isForkReleaseVersion('1.4.304')).toBe(false)
    expect(isForkReleaseVersion('1.4.305-rc.1')).toBe(false)
    expect(isForkReleaseVersion('1.4.281-hourly.202611281800')).toBe(false)
    expect(isForkReleaseVersion('1.4.304-dave')).toBe(false)
  })

  it('orders dave.k builds numerically and treats them as pre-releases', () => {
    expect(isPrereleaseVersion('1.4.304-dave.1')).toBe(true)
    expect(compareVersions('1.4.304-dave.2', '1.4.304-dave.1')).toBeGreaterThan(0)
    expect(compareVersions('1.4.304-dave.10', '1.4.304-dave.9')).toBeGreaterThan(0)
    expect(compareVersions('1.4.305-dave.1', '1.4.304-dave.9')).toBeGreaterThan(0)
    expect(compareVersions('1.4.304-dave.1', '1.4.304-dave.1')).toBe(0)
  })

  it('checks pre-releases for a fork build without any channel setting', () => {
    const policy = releaseSelectionPolicy({
      team: undefined,
      variant: 'default',
      version: FORK_VERSION,
      includePrerelease: false,
      ignoreDelay: false,
      getUpdateDelayDays: () => 0
    })
    expect(policy.includePrerelease).toBe(true)
  })

  it('applies the fork policy to fork builds and upstream behavior to anything else', () => {
    expect(getForkUpdatePolicy(FORK_VERSION)).toEqual({
      forkReleasesOnly: true,
      downloadInBackground: true,
      installOnWindowsQuit: true,
      honorUpdateDelay: false,
      stableFallback: false
    })
    expect(getForkUpdatePolicy('1.4.304')).toEqual({
      forkReleasesOnly: false,
      downloadInBackground: false,
      installOnWindowsQuit: false,
      honorUpdateDelay: true,
      stableFallback: true
    })
  })
})

describe('fork release feed', () => {
  beforeEach(() => {
    fetchReleaseFeedTags.mockReset()
  })

  it('never offers an upstream build to a fork build, even a newer stable one', async () => {
    const { fetchNewerReleaseTagsWithReadiness } =
      await import('../releases/updater-prerelease-feed')
    fetchReleaseFeedTags.mockResolvedValue(
      feed('v1.4.306', 'v1.4.305-rc.1', 'v1.4.304-dave.2', 'v1.4.304-dave.1')
    )
    const result = await fetchNewerReleaseTagsWithReadiness(FORK_VERSION, 2, {
      includePrerelease: true,
      skipDaemonProtocolHold: true
    })
    // The second tag is upstream's pre-release fallback (the running build), never an upstream build.
    expect(result.state).toBe('ready')
    expect(result.tags).toEqual(['v1.4.304-dave.2', 'v1.4.304-dave.1'])
  })

  it('reports no newer release when only upstream builds are newer', async () => {
    const { fetchNewerReleaseTagsWithReadiness } =
      await import('../releases/updater-prerelease-feed')
    fetchReleaseFeedTags.mockResolvedValue(feed('v1.4.306', 'v1.4.304-dave.1'))
    const result = await fetchNewerReleaseTagsWithReadiness(FORK_VERSION, 2, {
      includePrerelease: true,
      skipDaemonProtocolHold: true
    })
    expect(result.state).toBe('no-newer')
    expect(result.tags).toEqual([])
  })

  it('keeps upstream selection for a non-fork build', async () => {
    const { fetchNewerReleaseTagsWithReadiness } =
      await import('../releases/updater-prerelease-feed')
    fetchReleaseFeedTags.mockResolvedValue(feed('v1.4.306', 'v1.4.304-dave.1'))
    const result = await fetchNewerReleaseTagsWithReadiness('1.4.305', 1, {
      includePrerelease: false,
      skipDaemonProtocolHold: true
    })
    expect(result).toEqual({ state: 'ready', tags: ['v1.4.306'] })
  })
})

describe('fork automatic updates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    appState.version = FORK_VERSION
    fetchNewerReleaseTags.override = null
    fetchReleaseFeedTags.mockReset().mockResolvedValue(feed('v1.4.304-dave.2', FORK_VERSION))
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.quitAndInstall.mockClear()
    autoUpdater.downloadUpdate.mockClear()
    autoUpdater.setFeedURL.mockClear()
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.checkForUpdates.mockReset().mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.4.304-dave.2' })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function setup(mode: AutomaticUpdateMode, delayDays = 0): UpdaterSetup {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => mode,
      getUpdateDelayDays: () => delayDays,
      getLastUpdateCheckAt: Date.now
    })
    return updater
  }

  async function backgroundCheck(updater: UpdaterSetup): Promise<void> {
    updater.checkForUpdates()
    await vi.advanceTimersByTimeAsync(0)
  }

  it.each(['notify', 'auto'] as const)(
    'downloads in %s mode and installs only when Orca quits',
    async (mode) => {
      const updater = setup(mode)
      await backgroundCheck(updater)

      expect(autoUpdater.setFeedURL).toHaveBeenLastCalledWith(
        expect.objectContaining({
          url: 'https://github.com/DaveDev42/orca/releases/download/v1.4.304-dave.2'
        })
      )
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
      expect(autoUpdater.autoInstallOnAppQuit).toBe(true)

      autoUpdater.emit('update-downloaded', { version: '1.4.304-dave.2', files: [] })
      await vi.advanceTimersByTimeAsync(60_000)

      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
      updater.applyTeamPolicyBeforeQuit()
      expect(autoUpdater.autoInstallOnAppQuit).toBe(true)
      const status = updater.getUpdateStatus()
      expect(status).toMatchObject({
        state: 'downloaded',
        version: '1.4.304-dave.2',
        automaticDownload: true
      })
      expect(status).not.toHaveProperty('installing')
    }
  )

  it('does not hold a fork release for the update delay setting', async () => {
    fetchReleaseFeedTags.mockResolvedValue([
      { tag: 'v1.4.304-dave.2', version: '1.4.304-dave.2', releasedAt: Date.now() - 60_000 },
      { tag: `v${FORK_VERSION}`, version: FORK_VERSION, releasedAt: Date.now() - 3_600_000 }
    ])
    const updater = setup('notify', 30)
    await backgroundCheck(updater)
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('checks nothing when automatic updates are off', async () => {
    const updater = setup('off')
    await backgroundCheck(updater)
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('settles as up to date when no newer fork release exists', async () => {
    fetchReleaseFeedTags.mockResolvedValue(feed('v1.4.306', FORK_VERSION))
    const updater = setup('notify')
    await backgroundCheck(updater)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'not-available' })
  })

  it('keeps upstream behavior for a non-fork build: Notify mode does not download', async () => {
    appState.version = '1.4.304'
    fetchNewerReleaseTags.override = async () => ({ state: 'ready', tags: ['v1.4.305'] })
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.4.305' })
    })
    const updater = setup('notify')
    await backgroundCheck(updater)
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.4.305' })
  })

  describe('the hidden release channel picker', () => {
    const upstreamBuilds = [
      { channel: 'stable', targetTag: 'v1.4.306' },
      { channel: 'rc', targetTag: 'v1.4.307-rc.1' },
      { channel: 'hourly', targetTag: 'v1.4.307-hourly.202612281400' },
      { channel: 'adhoc', targetTag: 'v1.4.307-adhoc.20261228140000' }
    ] as const

    beforeEach(() => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
      vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64')
      releaseListFetch.mockClear()
    })

    it.each(upstreamBuilds)(
      'refuses to list, check for or install an upstream $channel build from a fork build',
      async (build) => {
        const updater = setup('off')
        autoUpdater.setFeedURL.mockClear()

        updater.checkForUpdatesFromMenu(build)
        await vi.advanceTimersByTimeAsync(0)

        expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
        expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
        expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
        expect(updater.getUpdateStatus()).toMatchObject({
          state: 'error',
          message: expect.stringContaining('fork build')
        })
        await expect(updater.listAvailableReleaseBuilds(build.channel)).rejects.toThrow(
          'fork build'
        )
        expect(releaseListFetch).not.toHaveBeenCalled()
      }
    )

    it('still switches a stock build to the chosen upstream build', async () => {
      appState.version = '1.4.304'
      const updater = setup('off')
      autoUpdater.setFeedURL.mockClear()

      updater.checkForUpdatesFromMenu(upstreamBuilds[0])
      await vi.advanceTimersByTimeAsync(0)

      expect(autoUpdater.setFeedURL).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://github.com/stablyai/orca/releases/download/v1.4.306'
        })
      )
      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
      await updater.listAvailableReleaseBuilds('stable')
      expect(releaseListFetch).toHaveBeenCalledTimes(1)
    })
  })
})
