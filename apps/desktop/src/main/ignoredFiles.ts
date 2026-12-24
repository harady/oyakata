// What Git ignores in a worktree and nobody could get back once it is deleted: a changed `.env`,
// notes in an ignored folder. Neither Git's status nor `git worktree remove` says a word about it.

import { lstat, opendir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isFolderIn } from '@oyakata/core'
import { checkLinks, diskOnce } from './drivePath.ts'

/** Folders of packages, builds and caches: installing, building or running makes them again. */
const MADE_AGAIN = new Set([
  'node_modules', 'bower_components', '.pnpm-store', '.yarn', 'vendor', 'Pods', '.venv', 'venv', '.tox',
  'dist', 'build', 'out', 'target', '_build', '.build', '.output', 'DerivedData',
  '.next', '.nuxt', '.svelte-kit', '.angular', '.expo', '.vite', '.turbo', '.parcel-cache', '.cache', '.gradle', '.dart_tool', '.terraform',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'coverage', '.nyc_output', 'test-results', 'playwright-report',
])
/**
 * Those nobody keeps anything of their own in. Git names a folder it ignores as one: a file named
 * in a `build` or a `vendor` says that Git tracks others there, or that a submodule is there.
 */
const NEVER_OWN = new Set(['node_modules', '__pycache__'])
const MADE_AGAIN_FILE = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\.eslintcache)$|\.(pyc|pyo|tsbuildinfo|log)$/
/** Folders whose name alone says too little: made again only next to what makes them. */
const MADE_BESIDE: readonly { folder: RegExp; beside: RegExp }[] = [
  { folder: /^(bin|obj)$/i, beside: /\.(cs|fs|vb)proj$/i },
  { folder: /^(Library|Temp|Logs)$/, beside: /^ProjectSettings$/ },
]

/** How much is looked at for one worktree. What is left after that is told of, not taken to be safe. */
const MOST_ENTRIES = 10_000
const MOST_BYTES = 256 * 1024 * 1024
const MOST_MS = 5_000

async function isMadeAgain(parent: string, name: string, folder: boolean): Promise<boolean> {
  if (!folder) return MADE_AGAIN_FILE.test(name)
  if (MADE_AGAIN.has(name)) return true
  const made = MADE_BESIDE.find((o) => o.folder.test(name))
  return !!made && (await readdir(parent).catch((): string[] => [])).some((other) => made.beside.test(other))
}

/**
 * Of what Git ignores in a worktree (`listed`, as its status names it: a folder ends in `/`), what
 * holds a file that the repository's own folder does not have, or has with other content. Links are
 * not told of: only they go, not what they lead to. Nor are `told`, folders named on their own.
 */
export async function ignoredOnlyHere(root: string, path: string, listed: readonly string[], told: readonly string[] = [], most = { entries: MOST_ENTRIES, bytes: MOST_BYTES, ms: MOST_MS }): Promise<string[]> {
  const left = { entries: most.entries, bytes: most.bytes }
  const end = Date.now() + most.ms
  const real = await realpath(path).catch(() => path)
  const top = await realpath(root).catch(() => root)
  const disk = diskOnce()
  const known = new Set(told.map((folder) => folder.replace(/\/$/, '')))

  const fileOnlyHere = async (file: string, size: number): Promise<boolean> => {
    // A link in the repository's own folder to the file here is no copy of it.
    await checkLinks(join(root, file), { given: root, real: top }, disk)
    const own = await realpath(join(root, file))
    if (isFolderIn(own, real)) return true
    const there = await stat(own)
    if (!there.isFile() || there.size !== size) return true
    left.bytes -= size * 2
    if (left.bytes < 0) return true
    return !(await readFile(join(path, file))).equals(await readFile(own))
  }
  const onlyHere = async (file: string): Promise<boolean> => {
    if (known.has(file)) return false
    if (--left.entries < 0 || Date.now() > end) return true
    try {
      const here = await lstat(join(path, file))
      if (here.isSymbolicLink()) return false
      if (!here.isDirectory()) return here.isFile() && (await fileOnlyHere(file, here.size))
      for await (const entry of await opendir(join(path, file))) {
        if (await isMadeAgain(join(path, file), entry.name, entry.isDirectory())) continue
        if (await onlyHere(`${file}/${entry.name}`)) return true
      }
      return false
    } catch {
      // Not in the repository's own folder, or not readable: not known to be anywhere else.
      return true
    }
  }

  const found: string[] = []
  for (const entry of listed) {
    const parts = entry.split('/').filter(Boolean)
    const name = parts.pop() ?? ''
    if (parts.some((part) => NEVER_OWN.has(part)) || (await isMadeAgain(join(path, ...parts), name, entry.endsWith('/')))) continue
    if (await onlyHere([...parts, name].join('/'))) found.push(entry)
  }
  return found
}
