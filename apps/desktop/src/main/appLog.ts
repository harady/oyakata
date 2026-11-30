// The app's log: what went wrong, kept in a file to look at or attach to a report (Help › Open
// logs folder). The main process's errors and warnings go there as they go to the console, and so
// do a page or a helper process that stopped unexpectedly. Written as it comes, without the main
// process waiting on the disk; a log grown past its size starts over, the one before kept.

import { createWriteStream, mkdirSync, renameSync, statSync, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'
import { app } from 'electron'

/** A log past this size is put aside (as main.old.log) when the app starts, and a new one begun. */
const LOG_MAX = 1024 * 1024

let out: WriteStream | null = null

/** The folder of the app's logs: in its data folder, so a test's or a development build's stays its own. */
export function logsFolder(): string {
  return join(app.getPath('userData'), 'logs')
}

function write(level: string, args: unknown[]): void {
  if (!out) return
  out.write(`${new Date().toISOString()} ${level} ${format(...args)}\n`)
}

/** Starts the log; once, early. */
export function startLog(version: string): void {
  if (out) return
  const folder = logsFolder()
  const file = join(folder, 'main.log')
  try {
    mkdirSync(folder, { recursive: true })
    // Once, as the app starts: a folder made and at most one file put aside.
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_MAX) renameSync(file, join(folder, 'main.old.log'))
    out = createWriteStream(file, { flags: 'a' })
    // A log that cannot be written is not worth stopping the app for.
    out.on('error', () => (out = null))
  } catch {
    return
  }
  write('info', [`Oyakata ${version} started (${process.platform} ${process.arch}, Electron ${process.versions.electron})`])
  for (const level of ['error', 'warn'] as const) {
    const toConsole = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      toConsole(...args)
      write(level, args)
    }
  }
  app.on('render-process-gone', (_e, _contents, details) => write('error', [`A page stopped: ${details.reason} (exit code ${details.exitCode})`]))
  app.on('child-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') write('error', [`A ${details.type} process stopped: ${details.reason} (exit code ${details.exitCode})${details.name ? `, ${details.name}` : ''}`])
  })
}
