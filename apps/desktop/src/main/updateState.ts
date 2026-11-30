// How the update's status moves, apart from the updater that moves it (updater.ts), so it can be
// checked on its own.
//
// An update downloaded and ready to install is not the end of looking: a newer one may come before
// the person restarts. The app keeps looking, quietly: the top bar keeps offering the one ready
// while a newer one downloads, and then offers that one. Restarting installs whichever is ready.

import type { UpdateStatus } from '../shared/api'

/** Whether a check may start now: not while one runs or a download is under way. */
export function mayCheck(status: UpdateStatus): boolean {
  return status.kind !== 'checking' && status.kind !== 'downloading'
}

/** The status while a check runs: shown as checking, unless an update is ready (it stays offered). */
export function whileChecking(status: UpdateStatus): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'checking' }
}

/** A newer version than the app's was found, and starts downloading. One ready stays offered meanwhile. */
export function onAvailable(status: UpdateStatus, version: string): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'downloading', version, percent: 0 }
}

/** How far the download is (shown only while nothing is ready). */
export function onProgress(status: UpdateStatus, percent: number): UpdateStatus {
  return status.kind === 'downloading' ? { ...status, percent: Math.round(percent) } : status
}

/** A version finished downloading: it is the one offered now. */
export function onDownloaded(_status: UpdateStatus, version: string): UpdateStatus {
  return { kind: 'ready', version }
}

/** A check found nothing newer than the app: up to date, unless one is ready. */
export function onNothingNewer(status: UpdateStatus, now: number): UpdateStatus {
  return status.kind === 'checking' ? { kind: 'up-to-date', checkedAt: now } : status
}

/** A check or download failed: said, unless one is ready (it is still there to install). */
export function onFailed(status: UpdateStatus, message: string): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'failed', message }
}
