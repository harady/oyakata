/**
 * Fills the submodules of a worktree just made, which git leaves empty. Only those the main folder
 * uses, and each from the address the main folder has for it, never one a branch brings: a pull
 * request can change `.gitmodules`. What the main folder has fetched is borrowed and then copied, so
 * little is downloaded, and nothing in the worktree needs the main folder's copy afterwards.
 *
 * The worktree can be worked in without them: one that cannot be fetched is left empty, as git had
 * it, and said with why. A part left behind would be worse than nothing, since git would list it as
 * a change of the worktree's.
 */

import { hidePassword } from '@oyakata/core'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { EmptySubmodule } from '../shared/api'
import { SUBMODULES_MS } from '../shared/worktreeWaits'
import { startGit } from './gitCloneStart'
import { git, SAFE_GIT } from './worktrees'

const TOO_LONG = 'It took too long.'
/** How long the end of a git that was stopped is waited for. */
const KILL_WAIT_MS = 3000
/** Fetched at the same time, among those of one repository. */
const AT_ONCE = 4

/** What `git config` lists under `submodule.<name>.<key>`, by name. */
async function settings(cwd: string, file: string | null, keys: string): Promise<Map<string, Record<string, string>>> {
  const read = await git(cwd, ['config', '-z', ...(file ? ['--file', file] : []), '--get-regexp', `^submodule\\..*\\.(${keys})$`], 10_000)
  const found = new Map<string, Record<string, string>>()
  for (const entry of read.ok ? read.out.split('\0') : []) {
    const line = entry.indexOf('\n')
    const key = entry.slice('submodule.'.length, line)
    const dot = key.lastIndexOf('.')
    if (line < 0 || dot < 1) continue
    found.set(key.slice(0, dot), { ...found.get(key.slice(0, dot)), [key.slice(dot + 1)]: entry.slice(line + 1) })
  }
  return found
}

/** A repository git can borrow from: not one with only part of its history or of its files. */
async function lends(gitDir: string): Promise<boolean> {
  if (!existsSync(join(gitDir, 'objects')) || existsSync(join(gitDir, 'shallow'))) return false
  return !/^\s*partialclone\s*=/im.test(await readFile(join(gitDir, 'config'), 'utf8').catch(() => ''))
}

/** Why git stopped: the first thing it says went wrong (what follows only repeats that it did). */
function why(output: string): string {
  const lines = output.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
  const line = lines.find((l) => /^(fatal|error|ssh|remote): /i.test(l)) ?? lines.at(-1) ?? 'Git could not fetch it.'
  return hidePassword(line.replace(/^(fatal|error): /i, '')).slice(0, 300)
}

/** Runs git until `end`; null when it did what was asked, else why not. */
function run(cwd: string, args: string[], end: number): Promise<string | null> {
  if (Date.now() >= end) return Promise.resolve(TOO_LONG)
  return new Promise((done) => {
    let output = ''
    let late = false
    const child = startGit([...SAFE_GIT, ...args], cwd)
    const timer = setTimeout(() => {
      late = true
      child.kill()
      // Something it started can hold its output open, and the end then never comes.
      setTimeout(() => done(TOO_LONG), KILL_WAIT_MS)
    }, end - Date.now())
    child.onOutput((text) => { output = (output + text).slice(-20_000) })
    child.onEnd((code, error) => {
      clearTimeout(timer)
      done(late ? TOO_LONG : code === 0 ? null : error ?? why(output))
    })
  })
}

interface Level {
  /** The folder to fill, and its repository. */
  folder: string
  gitDir: string
  /** The repository of the same folder in the main one, and its settings (null: those git reads there). */
  mainGitDir: string
  mainConfig: string | null
  /** From the worktree's folder on, with a slash at the end, or nothing. */
  prefix: string
}

async function fill(level: Level, end: number, empty: EmptySubmodule[]): Promise<void> {
  const { folder, gitDir, mainGitDir, mainConfig, prefix } = level
  if (!existsSync(join(folder, '.gitmodules'))) return
  const named = await settings(folder, '.gitmodules', 'path')
  const used = await settings(folder, mainConfig, 'url|update')
  const wanted = [...named].flatMap(([name, { path }]) => {
    const own = used.get(name)
    return path && own?.url && own.update !== 'none' ? [{ name, path, url: own.url }] : []
  })
  if (!wanted.length) return
  const listed = await git(folder, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...wanted.map((w) => w.path)], 30_000)
  const links = new Set(listed.out.split('\0').filter((l) => l.startsWith('160000 ')).map((l) => l.slice(l.indexOf('\t') + 1)))
  const left = wanted.filter((w) => links.has(w.path))

  const one = async ({ name, path, url }: (typeof left)[number]): Promise<void> => {
    const at = join(folder, path)
    // A hook of the repository's own may have filled it already.
    if ((await readdir(at).catch(() => [])).length) return
    const repository = join(gitDir, 'modules', name)
    const main = join(mainGitDir, 'modules', name)
    // One in another has its settings in a repository just made: given the main folder's address.
    if (mainConfig !== null) await git(folder, ['config', `submodule.${name}.url`, url], 10_000)
    const failed = await run(folder, ['--literal-pathspecs', 'submodule', 'update', '--checkout', ...((await lends(main)) ? ['--reference', main, '--dissociate'] : []), '--', path], end)
    if (failed !== null) {
      empty.push({ path: prefix + path, reason: failed })
      for (const part of [at, repository]) await rm(part, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
      await mkdir(at, { recursive: true }).catch(() => {})
      return
    }
    // Git leaves one alone that its settings turn off.
    if (!existsSync(join(at, '.git'))) return
    await fill({ folder: at, gitDir: repository, mainGitDir: main, mainConfig: join(main, 'config'), prefix: `${prefix}${path}/` }, end, empty)
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = left.shift(); next; next = left.shift()) await one(next)
  }))
}

/** Until when the submodules of worktrees whose making begins now are fetched. */
export const submodulesEnd = (): number => Date.now() + SUBMODULES_MS

/** Fills the submodules of a new worktree of `root`'s, until `end`. Those that could not be fetched, with why. */
export async function fillSubmodules(root: string, worktree: string, end: number): Promise<EmptySubmodule[]> {
  if (!existsSync(join(worktree, '.gitmodules'))) return []
  const [own, main] = await Promise.all([worktree, root].map((folder) => git(folder, ['rev-parse', '--absolute-git-dir'], 10_000)))
  if (!own!.ok || !main!.ok) return []
  const empty: EmptySubmodule[] = []
  await fill({ folder: worktree, gitDir: own!.out.trim(), mainGitDir: main!.out.trim(), mainConfig: null, prefix: '' }, end, empty)
  return empty.sort((a, b) => (a.path < b.path ? -1 : 1))
}
