// Runs a project's archive command in a worktree that is about to be deleted, with no window, and
// says how it ended. The worktree is deleted only once it has succeeded (see archiveCommand.ts).

import { setupLaunch } from '../../../../packages/core/src/worktreeSetup.ts'
import { killTree } from '../shared/childEnd.ts'
import { spawnHidden } from '../shared/hiddenChild.ts'

/** A command that has not ended by then is stopped, with what it started. */
export const ARCHIVE_TIMEOUT_MS = 120_000
/** The end of what it wrote, which says why it failed. */
const OUTPUT_KEPT = 16 * 1024

export type ArchiveEnd = { ok: true } | { ok: false; why: 'failed' | 'timeout' | 'stopped'; code?: number; output: string }

export interface ArchiveRunning {
  ended: Promise<ArchiveEnd>
  stop(): void
}

/** The command's program and arguments: as for a setup command, but for how its output and quotes are passed. */
export function archiveLaunch(command: string, platform: string, shell?: { file: string; args: string[] }): { file: string; args: string[]; verbatim?: true } {
  const { file, args } = setupLaunch(command, platform, shell)
  const last = args.at(-1)!
  const rest = args.slice(0, -1)
  if (/(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(file)) {
    // Its own messages come in the console's code page unless told otherwise.
    return { file, args: [...rest, `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${last}`] }
  }
  // cmd.exe reads its line as it is written (/s: all between the first and the last quote).
  // It takes one line: the next one runs only when the one before succeeded.
  if (/(?:^|[\\/])cmd(?:\.exe)?$/i.test(file)) return { file, args: [...rest, `"${last.split('\n').filter((line) => line.trim()).join(' && ')}"`], verbatim: true }
  return { file, args }
}

export function runArchive(command: string, options: { cwd: string; env: NodeJS.ProcessEnv; shell?: { file: string; args: string[] }; timeoutMs?: number }): ArchiveRunning {
  const launch = archiveLaunch(command, process.platform, options.shell)
  let why: 'failed' | 'timeout' | 'stopped' = 'failed'
  let output = Buffer.alloc(0)
  const child = spawnHidden(launch.file, launch.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Elsewhere than on Windows it leads a process group, ended as one (see killTree).
    detached: process.platform !== 'win32',
    ...(launch.verbatim ? { windowsVerbatimArguments: true } : {}),
  })
  const keep = (chunk: Buffer) => {
    output = Buffer.concat([output, chunk]).subarray(-OUTPUT_KEPT)
  }
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  const end = (as: 'timeout' | 'stopped') => {
    if (why !== 'failed') return
    why = as
    killTree(child, { group: true })
  }
  const ended = new Promise<ArchiveEnd>((resolve) => {
    let done = false
    const finish = (code: number | null, error?: string) => {
      if (done) return
      done = true
      clearTimeout(late)
      if (code === 0 && why === 'failed') return resolve({ ok: true })
      resolve({ ok: false, why, ...(code !== null && why === 'failed' ? { code } : {}), output: error ?? output.toString('utf8').trim() })
    }
    const late = setTimeout(() => end('timeout'), options.timeoutMs ?? ARCHIVE_TIMEOUT_MS)
    child.on('error', (e) => finish(null, e.message))
    child.on('close', (code) => finish(code))
    // Something it left running (a server) may hold its output open: not waited for long.
    child.on('exit', (code) => setTimeout(() => finish(code), 500))
  })
  return { ended, stop: () => end('stopped') }
}
