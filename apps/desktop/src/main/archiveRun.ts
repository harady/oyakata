// Runs a project's archive command in a worktree that is about to be deleted, with no window, and
// says how it ended. The worktree is deleted only once it has succeeded (see archiveCommand.ts).

import { isUtf8 } from 'node:buffer'
import { setupLaunch } from '../../../../packages/core/src/worktreeSetup.ts'
import { endWithConsole } from './consoleEnd.ts'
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

/** What Node calls the code pages that are not `windows-<number>` there. */
const CODE_PAGES: Record<string, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 866: 'ibm866', 874: 'windows-874' }

/** How this computer's console writes, asked of it: `chcp` ends with the code page's number in every language. */
function consoleDecoder(): Promise<TextDecoder | null> {
  return new Promise((resolve) => {
    let said = ''
    const child = spawnHidden('cmd.exe', ['/d', '/c', 'chcp'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })
    child.stdout?.on('data', (chunk: Buffer) => { said += chunk.toString('latin1') })
    child.on('error', () => resolve(null))
    child.on('close', () => {
      const page = /(\d+)\D*$/.exec(said)?.[1] ?? ''
      try {
        resolve(new TextDecoder(CODE_PAGES[page] ?? `windows-${page}`))
      } catch {
        resolve(null)
      }
    })
  })
}

/**
 * What a command wrote. On Windows some of it can be in the console's code page (cmd.exe's own words,
 * older programs) and some in UTF-8, so it is told apart line by line. The console is left as it is:
 * cmd.exe reads a batch file in the console's code page too.
 */
export async function archiveOutput(written: Buffer, platform: string, ofConsole = consoleDecoder): Promise<string> {
  if (platform !== 'win32' || isUtf8(written)) return written.toString('utf8').trim()
  const other = await ofConsole()
  const lines: string[] = []
  for (let from = 0; from < written.length; ) {
    const end = written.indexOf(10, from) + 1 || written.length
    const line = written.subarray(from, end)
    lines.push(other && !isUtf8(line) ? other.decode(line) : line.toString('utf8'))
    from = end
  }
  return lines.join('').trim()
}

export function runArchive(command: string, options: { cwd: string; env: NodeJS.ProcessEnv; shell?: { file: string; args: string[] }; timeoutMs?: number }): ArchiveRunning {
  const launch = archiveLaunch(command, process.platform, options.shell)
  let why: 'failed' | 'timeout' | 'stopped' = 'failed'
  let output = Buffer.alloc(0)
  const child = spawnHidden(launch.file, launch.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Elsewhere than on Windows it leads a process group, ended as one (see endWithConsole).
    detached: process.platform !== 'win32',
    ...(launch.verbatim ? { windowsVerbatimArguments: true } : {}),
  })
  let cut = false
  const keep = (chunk: Buffer) => {
    output = Buffer.concat([output, chunk])
    cut ||= output.length > OUTPUT_KEPT
    output = output.subarray(-OUTPUT_KEPT)
  }
  // From a whole line on: one begun in the middle of a letter cannot be read.
  const kept = () => output.subarray(cut ? output.indexOf(10) + 1 : 0)
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  const end = (as: 'timeout' | 'stopped') => {
    if (why !== 'failed') return
    why = as
    endWithConsole(child, { group: true })
  }
  const ended = new Promise<ArchiveEnd>((resolve) => {
    let done = false
    const finish = async (code: number | null, error?: string) => {
      if (done) return
      done = true
      clearTimeout(late)
      if (code === 0 && why === 'failed') return resolve({ ok: true })
      const text = error === undefined ? await archiveOutput(kept(), process.platform) : ''
      resolve({ ok: false, why, ...(code !== null && why === 'failed' ? { code } : {}), output: error ?? text })
    }
    const late = setTimeout(() => end('timeout'), options.timeoutMs ?? ARCHIVE_TIMEOUT_MS)
    child.on('error', (e) => void finish(null, e.message))
    child.on('close', (code) => void finish(code))
    // Something it left running (a server) may hold its output open: not waited for long.
    child.on('exit', (code) => setTimeout(() => void finish(code), 500))
  })
  return { ended, stop: () => end('stopped') }
}

/**
 * The archive commands asked for, by a name of their worktree. One can be stopped from the moment it
 * is asked for: what is looked at first takes a while, and the person sees Stop meanwhile. It is then
 * not started at all.
 */
export function archiveRuns<Other = never>() {
  const asked = new Map<string, { stopped: boolean; running?: ArchiveRunning; ended: Promise<ArchiveEnd | Other> }>()
  const stopOne = (one: { stopped: boolean; running?: ArchiveRunning }) => {
    one.stopped = true
    one.running?.stop()
  }
  return {
    /** `ready` looks at what has to be looked at first, and gives how to start it, or the answer when nothing is to run. */
    run(name: string, ready: () => Promise<(() => ArchiveRunning) | ArchiveEnd | Other>): Promise<ArchiveEnd | Other> {
      const already = asked.get(name)
      if (already) return already.ended
      const one: { stopped: boolean; running?: ArchiveRunning } = { stopped: false }
      const ended = (async () => {
        try {
          const next = await ready()
          if (one.stopped) return { ok: false as const, why: 'stopped' as const, output: '' }
          if (typeof next !== 'function') return next
          one.running = (next as () => ArchiveRunning)()
          return await one.running.ended
        } finally {
          asked.delete(name)
        }
      })()
      asked.set(name, Object.assign(one, { ended }))
      return ended
    },
    stop(name: string): void {
      const one = asked.get(name)
      if (one) stopOne(one)
    },
    get size(): number {
      return asked.size
    },
    stopAll(): void {
      for (const one of asked.values()) stopOne(one)
    },
  }
}
