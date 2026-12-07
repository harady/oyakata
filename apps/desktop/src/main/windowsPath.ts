// A program installed while the app runs adds its folder to the PATH Windows keeps, which a running
// process does not see. Read again when an agent is asked about again, so one just installed is
// found, and the sessions started from then on get it too (they take the app's PATH).

import { spawnHidden } from '../shared/hiddenChild.ts'

/** How long the answer is waited for; the PATH stays as it was after that. */
const READ_MS = 10_000

// Windows' own two lists, the machine's then the user's, as UTF-8: a folder may have any letters.
const READ_PATH =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine'); [Environment]::GetEnvironmentVariable('Path','User')"

const sameAs = (folder: string) => folder.replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase()

/**
 * The PATH with the folders of `kept` it lacks added at its end. Nothing is removed or moved: what
 * the app was started with still comes first.
 */
export function withAddedFolders(current: string, kept: string): string {
  const have = new Set(current.split(';').filter(Boolean).map(sameAs))
  const added: string[] = []
  for (const folder of kept.split(/[;\r\n]/)) {
    const key = sameAs(folder.trim())
    if (!key || have.has(key)) continue
    have.add(key)
    added.push(folder.trim())
  }
  return added.length ? [current.replace(/;+$/, ''), ...added].filter(Boolean).join(';') : current
}

/** Takes in the folders added to Windows' PATH since the app started. */
export function refreshWindowsPath(): Promise<void> {
  return new Promise((resolve) => {
    const child = spawnHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', READ_PATH], { stdio: ['ignore', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    const timer = setTimeout(() => child.kill(), READ_MS)
    const done = (code: number | null) => {
      clearTimeout(timer)
      if (code === 0) process.env.PATH = withAddedFolders(process.env.PATH ?? '', Buffer.concat(chunks).toString('utf8'))
      resolve()
    }
    child.stdout?.on('data', (d: Buffer) => chunks.push(d))
    child.on('error', () => done(null))
    child.on('close', done)
  })
}
