import { app } from 'electron'
import { getForkUpdatePolicy, type ForkUpdatePolicy } from './fork-update-source'

/** ORCA_UPDATER_DISABLED=1 turns the in-app updater off on a host whose version is managed elsewhere. */
export function isUpdaterAvailable(): boolean {
  return app.isPackaged && process.env.ORCA_UPDATER_DISABLED !== '1'
}

/** The update policy of the running build. */
export function runningForkUpdatePolicy(): ForkUpdatePolicy {
  return getForkUpdatePolicy(app.getVersion())
}

/**
 * The hidden channel picker (Settings, General, Updates) names upstream's repositories. Every request it makes
 * goes through this in the main process: a fork build refuses to list, check for or install such a build.
 */
export function assertUpstreamBuildsAllowed(): void {
  if (runningForkUpdatePolicy().forkReleasesOnly) {
    throw new Error('This is a fork build of Orca. It installs only its own releases.')
  }
}
