// How a repository's files are read before its folder is trusted: compared as they are on disk,
// without the filters the repository's own settings define. The person's own filters (Git LFS as
// it is usually set up) are kept.

import { existsSync } from 'node:fs'
import { normalize } from 'node:path'
import { repositoryTrusted, TRUST_FIRST } from './folderTrust'
import { submodulesOf } from './submodules'
import { git, type GitResult, type GitRun } from './worktrees'

/** The settings of the repository itself, as `git config --show-scope` names them. */
const OWN_SCOPES = new Set(['local', 'worktree'])

/**
 * The filters a repository's own settings define, from `git config --null --list --show-scope
 * --name-only`. All of them when it extends Git LFS (`lfs.extension.<name>.clean`), as the
 * person's own filter is then not only theirs.
 */
export function ownFilters(listed: string): string[] {
  const parts = listed.split('\0')
  const found = new Set<string>()
  const own = new Set<string>()
  let extended = false
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [scope, key] = [parts[i]!, parts[i + 1]!]
    const name = /^(filter\..+)\.(?:clean|smudge|process|required)$/s.exec(key)?.[1]
    if (name) found.add(name)
    if (!OWN_SCOPES.has(scope)) continue
    if (name) own.add(name)
    if (key.startsWith('lfs.extension.')) extended = true
  }
  return [...(extended ? found : own)]
}

/**
 * The variables that leave those filters out of one command. Given as variables, not as `-c`: there
 * a name with an `=` in it would be cut short. What the environment sets already is kept.
 */
export function withoutFilters(filters: readonly string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const before = Number.parseInt(env.GIT_CONFIG_COUNT ?? '', 10) || 0
  const set = filters.flatMap((name) => [[`${name}.clean`, ''], [`${name}.process`, ''], [`${name}.required`, 'false']])
  return {
    GIT_CONFIG_COUNT: String(before + set.length),
    ...Object.fromEntries(set.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${before + i}`, key], [`GIT_CONFIG_VALUE_${before + i}`, value]])),
  }
}

/** The command in git's words, after the options before it. */
function commandAt(args: readonly string[]): number {
  let at = 0
  while (args[at]?.startsWith('-')) at += args[at] === '-c' || args[at] === '-C' ? 2 : 1
  return at
}

/** Whether a command compares the files on disk, and so runs their clean filters. */
export function readsFiles(args: readonly string[]): boolean {
  const at = commandAt(args)
  const rest = args.slice(at + 1)
  switch (args[at]) {
    case 'status': case 'blame': return true
    case 'diff': return !rest.includes('--cached')
    case 'hash-object': return !rest.includes('--stdin')
    // Git looks for changes itself before it deletes one.
    case 'worktree': return rest[0] === 'remove'
    default: return false
  }
}

/** Commands that talk to a remote or put a commit's files on disk, and so may need what is not here. */
const GETS_MISSING = new Set(['checkout', 'checkout-index', 'cherry-pick', 'commit', 'fetch', 'ls-remote', 'merge', 'pull', 'push', 'read-tree', 'rebase', 'remote', 'reset', 'restore', 'revert', 'submodule', 'switch'])
/** Commands that look at no object: what they say does not depend on trust, which is asked with some of them. */
const NO_OBJECTS = new Set(['check-attr', 'check-ignore', 'check-ref-format', 'config', 'init', 'symbolic-ref', 'var'])
/** Read what is in the repository only. The second is for a git from before the first. */
const HERE_ONLY: NodeJS.ProcessEnv = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' }

/**
 * The variables for a command that only reads: what is in the repository already, until the folder is
 * trusted. Undefined where nothing is to be set.
 */
export async function objectsRead(cwd: string, args: readonly string[], run: GitRun): Promise<NodeJS.ProcessEnv | undefined> {
  const at = commandAt(args)
  const command = args[at] ?? ''
  const rest = args.slice(at + 1)
  if (GETS_MISSING.has(command) || (command === 'worktree' && rest[0] === 'add')) return undefined
  const looksAtNone = NO_OBJECTS.has(command) || (command === 'worktree' && rest[0] === 'list') || (command === 'rev-parse' && !rest.some((arg) => /[\^:~]/.test(arg)))
  return run.localObjectsOnly || looksAtNone || !(await repositoryTrusted(run.about ?? cwd)) ? HERE_ONLY : undefined
}

/** The filters of the repository's own that `git <before> …` in `cwd` would find; the failure when git cannot tell. */
async function filtersAt(cwd: string, before: readonly string[]): Promise<string[] | GitResult> {
  const listed = await git(cwd, [...before, 'config', '--null', '--list', '--show-scope', '--name-only'], 10_000)
  if (listed.ok) return ownFilters(listed.out)
  // A git from before `--show-scope` does not say whose each is: all are left out.
  const all = await git(cwd, [...before, 'config', '--null', '--list', '--name-only'], 10_000)
  return all.ok ? ownFilters(all.out.split('\0').flatMap((key) => (key ? ['local', key] : [])).join('\0') + '\0') : all
}

/** Whether a submodule checked out in the repository has filters of its own, or one cannot be told. */
async function submoduleFilters(cwd: string, before: readonly string[]): Promise<boolean> {
  const top = await git(cwd, [...before, 'rev-parse', '--show-toplevel'], 10_000)
  if (!top.ok) return true
  try {
    for (const { folder } of await submodulesOf(normalize(top.out.replace(/\r?\n$/, '')))) {
      const found = folder ? await filtersAt(folder, []) : []
      if (!Array.isArray(found) || found.length) return true
    }
    return false
  } catch {
    return true
  }
}

/** Whether the repository of a folder not trusted yet has filters of its own, in a submodule of it too. */
export async function ownFiltersBeforeTrust(folder: string): Promise<boolean> {
  if (await repositoryTrusted(folder)) return false
  const found = await filtersAt(folder, [])
  return !Array.isArray(found) || found.length > 0 || submoduleFilters(folder, [])
}

/**
 * How a command that reads the files (see readsFiles) is run: as it is once the folder is trusted.
 * Before that, without the repository's own filters. A submodule with its own cannot be read without
 * them from here: its files are left out and the answer is marked partial, or nothing is run when the
 * command asks for them by name. Or the failure to give in its place.
 */
export async function readingBeforeTrust(cwd: string, args: string[], run: GitRun): Promise<{ args: string[]; env?: NodeJS.ProcessEnv; partial?: true } | GitResult> {
  if (await repositoryTrusted(run.about ?? cwd)) return { args }
  const at = commandAt(args)
  const before = args.slice(0, at)
  const found = await filtersAt(cwd, before)
  if (!Array.isArray(found)) return found
  // The worktree git is to delete, where it looks for changes, can have settings of its own.
  const there = args[at] === 'worktree' && existsSync(args.at(-1)!) ? await filtersAt(args.at(-1)!, []) : []
  if (!Array.isArray(there)) return there
  const env = { ...withoutFilters([...new Set([...found, ...there])], { ...process.env, ...run.env }), GIT_NO_LAZY_FETCH: '1' }
  const looksInside = (args[at] === 'status' || args[at] === 'diff') && !args.some((arg) => /^--ignore-submodules(=(all|dirty))?$/.test(arg))
  if (!looksInside || !(await submoduleFilters(cwd, before))) return { args, env }
  if (args.includes('--ignore-submodules=none')) return { ok: false, out: '', err: TRUST_FIRST }
  return { args: [...args.slice(0, at + 1), '--ignore-submodules=dirty', ...args.slice(at + 1)], env, partial: true }
}
