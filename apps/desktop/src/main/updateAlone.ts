// An update taken by itself while Oyakata runs on with no window open, on Windows and macOS. Nobody
// sees the bar that offers it then: closed to its icon for days, the app would stay as it is for as
// long. With a window open nothing restarts unless the person presses for it.
//
// It is taken only once nothing has gone on for a while (`QUIET_MS`): the sessions rest, nothing
// waits to be sent or answered, no phone is connected, nothing is scheduled soon, and the version is one
// the sessions run on through. The app then comes back by its icon, with no window. A version that
// could not be installed is not tried by itself again; what waits for three days is told of once.
//
// What was decided is kept in a file, as it has to outlast the app.

import { readFileSync } from 'node:fs'
import { argsBesideLink } from '@oyakata/core'
import { writeFileInPlaceSync } from './fileInPlace'

/** Tests give shorter times. */
function testTime(name: string): number | undefined {
  const ms = Number(process.env[name])
  return ms > 0 ? ms : undefined
}

/** How long nothing may have gone on. */
export const QUIET_MS = testTime('OYAKATA_UPDATE_ALONE_QUIET_MS') ?? 10 * 60_000
export const LOOK_EVERY_MS = Math.min(30_000, QUIET_MS / 4)
/** Not twice in this time: Latest can have several versions a day. */
const APART_MS = 24 * 60 * 60_000
/** An update that waited this long with no window open is told of. */
export const TELL_AFTER_MS = 3 * 24 * 60 * 60_000
/** Not looked at again so soon when the file could not be installed. */
const LATER_MS = 60 * 60_000
/** As long as the session host waits for the new version (see updateIpc.ts): one started later was opened by someone. */
const BACK_WITHIN_MS = 15 * 60_000
/** Set for the installer, which then starts the app again where it would ask (scripts/installer.nsh). */
export const ALONE_VAR = 'OYAKATA_UPDATE_ALONE'
/** Given, with the version, to the app started again because that version's installer did not begin (see startAgain). */
export const NOT_BEGUN = '--update-not-begun='
/** Options that tell how one start came about. `--opened-at-login` (see openAtLogin.ts) would start it with no window. */
const FOR_ONE_START = ['--resume-claude', '--updated', '--opened-at-login']
/**
 * What of the arguments goes along when the app starts again by itself: the options. A folder, a link
 * or a conversation to resume was for that one start.
 * `ownFolder`: run from source, where the first is the app's own.
 */
export function argsToStartAgain(argv: readonly string[], ownFolder: boolean): string[] {
  const own = ownFolder ? 2 : 1
  const options = argsBesideLink(argv).slice(own).filter((arg) => arg.startsWith('-') && !FOR_ONE_START.includes(arg) && !arg.startsWith(NOT_BEGUN))
  return [...argv.slice(1, own), ...options]
}

interface Kept {
  /** It closed to install `version`: over once the app starts. */
  going?: { version: string; from: string; at: number }
  wentAt?: number
  /** The versions that could not be installed, the latest last. */
  failed?: string[]
  /** An update has waited since, with no window open; `from`: the version it waits in. */
  waits?: { since: number; from: string; told?: true }
}

export interface AloneParts {
  /** The version that is ready to install, or null. */
  ready(): string | null
  /** Whether updates are downloaded and installed by themselves (the settings). */
  wanted(): boolean
  /** Whether a window can be seen, minimized or not. */
  windowOpen(): boolean
  /** What goes on, waits or is about to begin; null when nothing. Asked often. */
  busy(): string | null
  /** What is over in a moment, or begins in one: waited for, the quiet time so far counting on. */
  notNow(): boolean
  /** Work in terminals. Checked while otherwise quiet and again after checking the installer. */
  busyBesides(): Promise<string | null>
  /** Whether the downloaded file can be installed. */
  installable(): Promise<boolean>
  go(): void
  tell(version: string): void
}

const text = (v: unknown): v is string => typeof v === 'string'
const when = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A missing file has no history. A temporarily unreadable one may name a failed update. */
function read(file: string): Kept | null {
  let contents: string
  try {
    contents = readFileSync(file, 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null
  }
  try {
    const raw = JSON.parse(contents) as Kept
    const { going, wentAt, failed, waits } = raw
    return {
      ...(going && text(going.version) && text(going.from) && when(going.at) ? { going } : {}),
      ...(when(wentAt) ? { wentAt } : {}),
      ...(Array.isArray(failed) ? { failed: failed.filter(text) } : {}),
      ...(waits && when(waits.since) && text(waits.from) ? { waits: { since: waits.since, from: waits.from, ...(waits.told === true ? { told: true } : {}) } } : {}),
    }
  } catch {
    return {}
  }
}

export class UpdateAlone {
  private readonly file: string
  private readonly version: string
  private kept: Kept | null
  private quietSince: number | null = null
  private lookedAt = 0
  private notBefore = 0
  private looking = false

  constructor(file: string, version: string) {
    this.file = file
    this.version = version
    this.kept = read(file)
    if (!this.kept) console.warn('Oyakata could not read its update history. Automatic installation will wait until it can.')
  }

  /** False when it could not be kept: then nothing is begun that relies on it. */
  private keep(next: Kept): boolean {
    this.kept = next
    try {
      writeFileInPlaceSync(this.file, JSON.stringify(next))
      return true
    } catch (err) {
      console.warn('Oyakata could not save what it knows of its updates:', err)
      return false
    }
  }

  /**
   * As the app starts, once: whether it comes back from an update it took by itself, and so opens no
   * window. `byInstaller`: it was started by what installed the update, as far as that can be told.
   */
  back(byInstaller: boolean, now = Date.now()): boolean {
    if (!this.kept) return false
    const { going, ...rest } = this.kept
    if (!going) return false
    const failed = this.version === going.from
    if (failed) console.warn(`The update to ${going.version} was not installed: it is not tried by itself again`)
    else console.info(`Updated by itself from ${going.from} to ${this.version}`)
    this.keep(failed ? { ...rest, failed: [...(rest.failed ?? []).filter((v) => v !== going.version), going.version].slice(-10) } : { wentAt: going.at })
    return byInstaller && now >= going.at && now - going.at < BACK_WITHIN_MS
  }

  async look(p: AloneParts, now = Date.now()): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      await this.lookOnce(p, now)
    } finally {
      this.looking = false
    }
  }

  private async terminalBusy(p: AloneParts, now: number): Promise<boolean> {
    if (!(await p.busyBesides())) return false
    // Listing processes can be costly. Wait before checking again and count no quiet time in between.
    this.notBefore = now + QUIET_MS
    return true
  }

  private async lookOnce(p: AloneParts, now: number): Promise<void> {
    // The computer slept, or its clock was set: what went on meanwhile is not known.
    if (now < this.lookedAt || now - this.lookedAt > 4 * LOOK_EVERY_MS) this.quietSince = null
    this.lookedAt = now
    if (!this.kept) {
      this.kept = read(this.file)
      if (!this.kept) return
      // A delayed read can still tell us the last attempt failed. Startup has already decided about windows.
      this.back(false, now)
    }
    const version = p.ready()
    if (!version) return void (this.quietSince = null)
    if (p.windowOpen()) {
      this.quietSince = null
      if (this.kept.waits) this.keep({ ...this.kept, waits: undefined })
      return
    }
    const waits = this.kept.waits?.from === this.version ? this.kept.waits : undefined
    if (!waits || waits.since > now) this.keep({ ...this.kept, waits: { since: now, from: this.version } })
    else if (!waits.told && now - waits.since >= TELL_AFTER_MS && this.keep({ ...this.kept, waits: { ...waits, told: true } })) {
      console.info(`The update to ${version} has waited for days with no window open${p.wanted() ? `: ${p.busy() ?? 'nothing goes on now'}` : ', and is not to be taken by itself'}`)
      p.tell(version)
    }

    const { wentAt, failed } = this.kept
    const mayNot = !p.wanted() || failed?.includes(version) || (wentAt !== undefined && wentAt <= now && now - wentAt < APART_MS) || now < this.notBefore
    if (mayNot || p.busy() || await this.terminalBusy(p, now)) return void (this.quietSince = null)
    this.quietSince ??= now
    if (now - this.quietSince < QUIET_MS || p.notNow()) return
    if (!(await p.installable())) {
      this.notBefore = now + LATER_MS
      this.quietSince = null
      return
    }
    // Something may have begun while that was found out.
    if (await this.terminalBusy(p, now) || p.windowOpen() || p.busy() || p.ready() !== version || !p.wanted()) return void (this.quietSince = null)
    if (p.notNow()) return
    if (!this.keep({ ...this.kept, wentAt: now, going: { version, from: this.version, at: now } })) return void (this.notBefore = now + LATER_MS)
    console.info(`Nothing goes on and no window is open: updating to ${version}`)
    p.go()
  }
}
