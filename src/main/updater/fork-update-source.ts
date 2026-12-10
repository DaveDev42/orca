import { app } from 'electron'

// Fork builds update from the fork's own GitHub releases, never from the upstream repo.
export const UPDATE_RELEASE_REPO = 'DaveDev42/orca'

export const UPDATE_FEED = {
  provider: 'generic',
  url: `https://github.com/${UPDATE_RELEASE_REPO}/releases/latest/download`
} as const

/** ORCA_UPDATER_DISABLED=1 turns the in-app updater off on a host whose version is managed elsewhere. */
export function isUpdaterAvailable(): boolean {
  return app.isPackaged && process.env.ORCA_UPDATER_DISABLED !== '1'
}

// Fork releases are `v1.4.N-dave.k` GitHub pre-releases; nothing else in the feed is a fork build.
const FORK_RELEASE_VERSION = /^v?\d+\.\d+\.\d+-dave\.\d+$/

export function isForkReleaseVersion(versionOrTag: string): boolean {
  return FORK_RELEASE_VERSION.test(versionOrTag)
}

export type ForkUpdatePolicy = {
  /** Offer only `-dave.k` releases, so a fork build never moves to an upstream build. */
  forkReleasesOnly: boolean
  /** Download a new release in the background whenever automatic checks are on (not only in Auto mode). */
  downloadInBackground: boolean
  /** Install a finished download when Orca quits on Windows too; upstream waits for "Restart to update" there. */
  installOnWindowsQuit: boolean
  /** Hold releases for the Settings update delay. */
  honorUpdateDelay: boolean
  /** With no newer pre-release, fall back to the repo's latest stable release (the fork has none). */
  stableFallback: boolean
}

const UPSTREAM_POLICY: ForkUpdatePolicy = {
  forkReleasesOnly: false,
  downloadInBackground: false,
  installOnWindowsQuit: false,
  honorUpdateDelay: true,
  stableFallback: true
}

// Why: a fork build downloads each fork release as soon as it is out and installs it when Orca quits
// (electron-updater autoInstallOnAppQuit), so an update never restarts Orca while it is in use. Upstream dropped
// that on Windows because the installer leaves Orca and its CLI missing for 10-30s (STA-40784); a fork host is
// unattended, so a build that waits for a click would stay behind. Fork
// releases ship only after the port gates, so the update delay would only hold them back.
const FORK_POLICY: ForkUpdatePolicy = {
  forkReleasesOnly: true,
  downloadInBackground: true,
  installOnWindowsQuit: true,
  honorUpdateDelay: false,
  stableFallback: false
}

/** The update policy for a running version: fork releases follow the fork policy, anything else upstream's. */
export function getForkUpdatePolicy(version: string = app.getVersion()): ForkUpdatePolicy {
  return isForkReleaseVersion(version) ? FORK_POLICY : UPSTREAM_POLICY
}

/**
 * The hidden channel picker (Settings, General, Updates) names upstream's repositories. Every request it makes
 * goes through this in the main process: a fork build refuses to list, check for or install such a build.
 */
export function assertUpstreamBuildsAllowed(): void {
  if (getForkUpdatePolicy().forkReleasesOnly) {
    throw new Error('This is a fork build of Orca. It installs only its own releases.')
  }
}
