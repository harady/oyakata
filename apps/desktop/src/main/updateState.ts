// How the update's status moves, apart from the updater that moves it (updater.ts), so it can be
// checked on its own.
//
// An update downloaded and ready to install is not the end of looking: a newer one may come before
// the person restarts. The app keeps looking, quietly: the top bar keeps offering the one ready
// while a newer one downloads, and then offers that one. Restarting installs whichever is ready.

import type { UpdateChannel } from '@oyakata/core'
import type { UpdateStatus } from '../shared/api'

/** Whether a check may start now: not while one runs or a download is under way. */
export function mayCheck(status: UpdateStatus): boolean {
  return status.kind !== 'checking' && status.kind !== 'downloading'
}

/** The status while a check runs: shown as checking, unless an update is ready (it stays offered). */
export function whileChecking(status: UpdateStatus): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'checking' }
}

/**
 * Whether a check downloads what it finds, on a Mac with an update ready: only a version other than
 * the one ready. There a download, even of the same version, has Squirrel unpack it again, and the
 * one unpacked before is gone until it has; restarting meanwhile opens the version that runs.
 */
export function downloadsOnMac(status: UpdateStatus, found: string | undefined): boolean {
  return status.kind !== 'ready' || (!!found && found !== status.version)
}

/** A newer version is offered for download or starts downloading. One ready stays offered. */
export function onAvailable(status: UpdateStatus, version: string, download = true): UpdateStatus {
  if (status.kind === 'ready') return status
  return download ? { kind: 'downloading', version, percent: 0 } : { kind: 'available', version }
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

/** The only newer version has no files yet: said, unless one is ready. */
export function onPreparing(status: UpdateStatus, version: string): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'preparing', version }
}

/** A check or download failed: said, unless one is ready (it is still there to install). */
export function onFailed(status: UpdateStatus, message: string): UpdateStatus {
  return status.kind === 'ready' ? status : { kind: 'failed', message }
}

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/**
 * How long until the app looks again by itself, after so many checks in a row that came to nothing
 * (failed, or the newer version still being built): soon after the first ones, as most such trouble
 * passes by itself, then by the hour. Versions come to Latest several times a day, to Stable once.
 */
export function nextCheckAfter(failures: number, channel: UpdateChannel): number {
  if (failures === 0) return channel === 'latest' ? HOUR_MS : 4 * HOUR_MS
  return failures === 1 ? 10 * MINUTE_MS : failures === 2 ? 30 * MINUTE_MS : HOUR_MS
}
