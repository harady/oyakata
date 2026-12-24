// The app's log: what went wrong, kept in a file to look at or attach to a report (Help › Open
// logs folder). The main process's errors and warnings go there as they go to the console (what
// is only worth knowing, with nothing wrong, too: `console.info`), and so do a page or a
// helper process that stopped unexpectedly, and what a window's page marks for it.
// Written as it comes, without the main process waiting on the disk.
//
// - Bounded: a log past LOG_MAX is put aside (main.old.log; the ones before it move on to
//   main.old.2.log and so on, and past OLD_KEPT the oldest is dropped) and a new
//   one begun, as the app starts and while it runs (it may run for days), so the two together
//   never pass (OLD_KEPT + 1) times that. A week of ordinary use is far under one file.
// - What a week's steadiness is counted from: a page that stopped answering (and answered again),
//   and a "quit" line when the app ends on purpose. A start with no such line before it follows
//   a crash, a kill or a power cut.
// - Nothing secret: the secrets the app knows (the session host's token, the status hooks' keys,
//   environment variables named as keys or tokens) are hidden by their value, and anything that
//   looks like one by its shape (see logLine in core); a long line is cut short. The home folder
//   is written as `~`, and a session by its ID, not its title (which may repeat what was asked).

import { appendFileSync, createWriteStream, mkdirSync, renameSync, statSync, type WriteStream } from 'node:fs'
import { rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { app, BrowserWindow } from 'electron'
import { hideHome, logLine } from '@oyakata/core'
import { FOR_THE_LOG } from '../shared/pageLog'

/** A log past this size is put aside and a new one begun. */
const LOG_MAX = 1024 * 1024
/** How many logs put aside are kept: main.old.log, main.old.2.log, and so on. */
const OLD_KEPT = 5
/** Environment variables whose values are hidden in the log, by their names. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE/i
/** Shorter values are not hidden by value (they would mask ordinary words). */
const SECRET_MIN = 8

let out: WriteStream | null = null
let written = 0
let file = ''
let turning = false
/** When writing the log last failed; 0 while it has not. */
let failedAt = 0
/** How long after a failure the log is opened again. */
const REOPEN_MS = 60_000
/** Lines written while the log is being turned over, for the new one. */
let held: string[] = []
const secrets = new Set<string>()

/** The folder of the app's logs: in its data folder, so a test's or a development build's stays its own. */
export function logsFolder(): string {
  return join(app.getPath('userData'), 'logs')
}

/** A secret the app holds, never to be written to the log as it is. */
export function hideInLog(secret: string | undefined): void {
  if (secret && secret.length >= SECRET_MIN) secrets.add(secret)
}

function open(): void {
  out = createWriteStream(file, { flags: 'a' })
  // A log that cannot be written is not worth stopping the app for. It is opened again a while
  // later: a disk that was full may have room by then.
  out.on('error', () => {
    out = null
    failedAt = Date.now()
  })
}

/** The name of the nth log put aside (1 is the newest). */
export function oldLogName(n: number): string {
  return n <= 1 ? 'main.old.log' : `main.old.${n}.log`
}

/** Puts the log aside and begins a new one, without waiting on the disk meanwhile. */
function turnOver(): void {
  if (!out || turning) return
  turning = true
  const old = out
  out = null
  old.end(() => {
    void (async () => {
      // Each log put aside moves one place on, the oldest one over the end.
      for (let n = OLD_KEPT - 1; n >= 1; n--) await rename(join(logsFolder(), oldLogName(n)), join(logsFolder(), oldLogName(n + 1))).catch(() => {})
      await rename(file, join(logsFolder(), oldLogName(1))).catch(() => {})
    })()
      .finally(() => {
        written = 0
        turning = false
        try {
          open()
        } catch {
          // As above.
        }
        const lines = held
        held = []
        for (const line of lines) put(line)
      })
  })
}

function put(line: string): void {
  if (turning) {
    // Kept for the new log, a few at most (the turn takes a moment).
    if (held.length < 1000) held.push(line)
    return
  }
  if (!out) return
  out.write(line)
  written += Buffer.byteLength(line)
  if (written > LOG_MAX) turnOver()
}

function write(level: string, args: unknown[]): void {
  if (!out && !turning && failedAt && Date.now() - failedAt > REOPEN_MS) {
    failedAt = 0
    open()
  }
  if (!out && !turning) return
  let text = format(...args)
  for (const secret of secrets) text = text.split(secret).join('[hidden]')
  put(`${new Date().toISOString()} ${level} ${logLine(hideHome(text, homedir()))}\n`)
}

/** Starts the log; once, early. */
export function startLog(version: string): void {
  if (out) return
  const folder = logsFolder()
  file = join(folder, 'main.log')
  for (const [name, value] of Object.entries(process.env)) if (SECRET_NAME.test(name)) hideInLog(value)
  try {
    // Once, as the app starts: a folder made and at most one file put aside.
    mkdirSync(folder, { recursive: true })
    written = statSync(file, { throwIfNoEntry: false })?.size ?? 0
    if (written > LOG_MAX) {
      for (let n = OLD_KEPT - 1; n >= 1; n--) {
        try {
          renameSync(join(folder, oldLogName(n)), join(folder, oldLogName(n + 1)))
        } catch {
          // There may be no log that old yet.
        }
      }
      renameSync(file, join(folder, oldLogName(1)))
      written = 0
    }
    open()
  } catch {
    return
  }
  write('info', [`Oyakata ${version} started (${process.platform} ${process.arch}, Electron ${process.versions.electron})`])
  for (const level of ['error', 'warn', 'info'] as const) {
    const toConsole = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      toConsole(...args)
      write(level, args)
    }
  }
  // What a window's page marks for the log (see FOR_THE_LOG). Only the app's own windows: the
  // pages of its browser (webviews) are anyone's.
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() !== 'window') return
    // A page that stops answering is the freeze a week's steadiness is counted from.
    contents.on('unresponsive', () => write('warn', [`A page became unresponsive (page ${contents.id})`]))
    contents.on('responsive', () => write('info', [`A page is responding again (page ${contents.id})`]))
    contents.on('console-message', ({ level, message }) => {
      if (level === 'warning' && message.startsWith(FOR_THE_LOG)) {
        write('warn', [`${message.slice(FOR_THE_LOG.length)} (page ${contents.id}, ${BrowserWindow.getAllWindows().length} windows open)`])
      }
    })
  })
  // The app quitting on purpose. Written in one step, as the process is about to end; a start
  // that follows no such line ended in a crash, a kill or a power cut.
  app.on('will-quit', () => {
    try {
      appendFileSync(file, `${new Date().toISOString()} info Oyakata ${version} quit\n`)
    } catch {
      // A log that cannot be written is not worth stopping the app for.
    }
  })
  app.on('render-process-gone', (_e, _contents, details) => write('error', [`A page stopped: ${details.reason} (exit code ${details.exitCode})`]))
  app.on('child-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') write('error', [`A ${details.type} process stopped: ${details.reason} (exit code ${details.exitCode})${details.name ? `, ${details.name}` : ''}`])
  })
}
