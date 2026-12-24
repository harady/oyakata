// Cloning a repository from a Git address, for a session's first folder (the page asks for the
// address and a folder to put it in). The address comes from outside, so git is started with it as
// one argument, never through a shell, after cloneAddress has taken it (https or ssh, nothing that
// begins with a dash). Git never asks for a password: what it says is shown as it is, with any
// password of an address hidden, and a password is not left in the clone's remote. Cancelling takes
// away only the folder this made.

import { lstatSync, mkdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { addressHasPassword, addressWithoutPassword, cloneAddress, cloneArgs, cloneProgress, hidePassword, isNetworkPath } from '@oyakata/core'
import { removeFolderSync } from './removeFolder.ts'

export type CloneResult = { ok: true; folder: string } | { ok: false; error: string; cancelled?: boolean }
export interface CloneProgress { step: string; percent: number | null }

/** A program started: its output as it comes, how it ends, and a way to stop it. */
export interface CloneProcess {
  onOutput(listener: (text: string) => void): void
  onEnd(listener: (code: number | null, error?: string) => void): void
  kill(): void
}
/** After a cancel, how long the end of git is waited for before the clone is taken away anyway. */
export const CANCEL_WAIT_MS = 3000

/**
 * The ssh command to clone with: the one the person set, with BatchMode added, so that ssh says "Host key verification
 * failed." where it would ask a question nobody can answer (an unknown host, a key's passphrase) on a console that is not
 * shown. It is looked for in the order git uses: GIT_SSH_COMMAND, core.sshCommand, then GIT_SSH. Only ssh (ssh or
 * ssh.exe, as Windows' own OpenSSH is chosen) gets the option; another program, such as plink, is kept as it is, since
 * what it takes as options is not known (undefined: git runs what the person set).
 */
export function sshWithoutQuestions(env: Record<string, string | undefined>, configured: string | undefined): string | undefined {
  const set = env.GIT_SSH_COMMAND?.trim() || configured?.trim()
  if (set) return isSsh(/^(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(set)?.slice(1).find(Boolean) ?? '') ? `${set} -o BatchMode=yes` : undefined
  const program = env.GIT_SSH?.trim()
  if (!program) return 'ssh -o BatchMode=yes'
  if (!isSsh(program)) return undefined
  // Run through sh by git: forward slashes, and quotes for a path with spaces.
  return `"${program.replace(/\\/g, '/').replace(/(["$\`])/g, '\\$1')}" -o BatchMode=yes`
}
function isSsh(program: string): boolean {
  return /^ssh(\.exe)?$/i.test(program.split(/[\\/]/).pop() ?? '')
}
export type CloneStart = (args: string[], cwd: string) => CloneProcess

/** What Windows says while a program still has something of the folder open (as removeFolder.ts waits for). */
const IN_USE = new Set(['EBUSY', 'ENOTEMPTY', 'EPERM', 'EMFILE', 'ENFILE'])
const REASON: Record<string, string> = {
  empty: 'Enter a Git address.',
  option: 'That is not a Git address.',
  scheme: 'Only https and ssh addresses can be cloned.',
  invalid: 'That is not a Git address.',
}
const TAIL = 4000

/** What git said last, as lines (its progress lines left out), with any password hidden. */
function said(output: string): string {
  const lines = output.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && !/^(Receiving|Resolving|Counting|Compressing|Updating|remote: (Counting|Compressing|Total|Enumerating))/.test(l))
  return hidePassword(lines.slice(-6).join('\n'))
}

export interface RunningClone {
  /** The end: the folder cloned, or what went wrong. */
  done: Promise<CloneResult>
  /** Stops it and takes away the folder it made. */
  cancel(): void
}

/** Clones `address` into a new folder in `parent`, named after the repository. Refuses a folder that is there already. */
export function cloneRepository(address: unknown, parent: unknown, onProgress: (p: CloneProgress) => void, start: CloneStart, remove: (path: string, retries: number) => void = removeFolderSync): RunningClone {
  const refuse = (error: string): RunningClone => ({ done: Promise.resolve({ ok: false, error }), cancel: () => {} })
  const taken = cloneAddress(address)
  if (!taken.ok) return refuse(REASON[taken.reason] ?? REASON.invalid!)
  if (typeof parent !== 'string' || !isAbsolute(parent) || isNetworkPath(parent)) return refuse('Choose the folder to put it in.')
  const into = resolve(parent)
  try {
    if (!statSync(into).isDirectory()) return refuse('Choose the folder to put it in.')
  } catch {
    return refuse('That folder is not there.')
  }
  const folder = join(into, taken.name)
  // Whatever is at that name, a file, a folder or a broken link, is not ours to write into or to take away.
  // Taken in one step, so two windows (or two programs) asking for the same name cannot both get it: the one that fails
  // never owns the folder, and so never takes it away. Git clones into the empty folder.
  let made: { dev: bigint; ino: bigint }
  try {
    mkdirSync(folder)
    // What was made, to know it again: a folder that something else took the place of is not taken away.
    const found = lstatSync(folder, { bigint: true })
    made = { dev: found.dev, ino: found.ino }
  } catch (e) {
    return refuse((e as NodeJS.ErrnoException).code === 'EEXIST' ? 'A folder or file of that name is there already.' : 'That folder cannot be written to.')
  }

  let cancelled = false
  let output = ''
  let child: CloneProcess | null = null
  let giveUp: () => void = () => {}
  const done = new Promise<CloneResult>((finish) => {
    const clean = () => {
      // Only the folder this started, and only inside the folder asked for.
      if (!resolve(folder).startsWith(into.endsWith(sep) ? into : into + sep)) return
      // Tried again while Windows says it is in use, and each time it is the folder made that is looked at again:
      // what took its place while waiting is not taken away.
      for (let tried = 0; tried < 6; tried++) {
        try {
          const now = lstatSync(folder, { bigint: true, throwIfNoEntry: false })
          if (!now || !now.isDirectory() || now.dev !== made.dev || now.ino !== made.ino) return
          return remove(folder, 0)
        } catch (e) {
          // Only "in use" is waited for, and not after the last try; any other error leaves it for the person.
          if (tried === 5 || !IN_USE.has((e as NodeJS.ErrnoException).code ?? '')) return
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, (tried + 1) * 100)
        }
      }
      // Still in use: left for the person.
    }
    let settled = false
    const fail = (error: string) => {
      if (settled) return
      settled = true
      clean()
      finish({ ok: false, error, ...(cancelled ? { cancelled: true } : {}) })
    }
    giveUp = () => fail('Cancelled.')
    child = start(cloneArgs(taken.url, folder), into)
    child.onOutput((text) => {
      output = (output + text).slice(-TAIL)
      const p = cloneProgress(text)
      if (p) onProgress(p)
    })
    child.onEnd((code, error) => {
      if (cancelled) return fail('Cancelled.')
      if (code !== 0) return fail(error ? hidePassword(error) : said(output) || 'Git could not clone it.')
      if (!addressHasPassword(taken.url)) return finish({ ok: true, folder })
      // Not left in the clone's settings.
      const set = start(['-C', folder, 'remote', 'set-url', 'origin', addressWithoutPassword(taken.url)], into)
      child = set
      // Cancelling now stops this one, and the clone is taken away rather than reported as made.
      set.onEnd((setCode) => {
        if (cancelled) return fail('Cancelled.')
        return setCode === 0 ? finish({ ok: true, folder }) : fail('The clone was made, but its address could not be cleaned of the password.')
      })
    })
  })
  return {
    done,
    cancel: () => {
      cancelled = true
      child?.kill()
      // A program left running by the one stopped can hold its output open, and the end then never comes: not waited for for ever.
      setTimeout(() => giveUp(), CANCEL_WAIT_MS)
    },
  }
}
