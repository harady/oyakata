// What the edited files of a folder hold, kept before their changes are discarded (see filesBefore.ts):
// the lines the person wrote before the agent's go with them. New files are not: they go to the trash.

import { lstat, realpath } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { changesOwner, type Unkept } from '../shared/filesBefore.ts'
import { disabledFilters, exactIndexPathspec, gitIn, repoOf, type Repo } from './changes.ts'
import { keepFilesBefore, settleFilesBefore } from './filesBefore.ts'

/** Discards with `run` once what the files hold is kept, or says which could not be, unless `unkeptToo`. `changed`: told when what is kept did. */
export async function keptBeforeDiscard<T>(folder: unknown, paths: readonly unknown[], unkeptToo: boolean, run: () => Promise<T>, changed: () => void): Promise<T | Unkept> {
  // What is wrong with the request is for the discard to say.
  const repo = typeof folder === 'string' && paths.length && paths.every((path) => typeof path === 'string') ? await repoOf(folder).catch(() => null) : null
  if (!repo) return run()
  const top = await realpath(repo.top)
  // In the repository only, as Git names them: the discard refuses any other.
  const files = (paths as string[]).map((path) => resolve(top, path)).filter((file) => file.startsWith(top.endsWith(sep) ? top : top + sep))
  const { id, unkept } = await keepFilesBefore(changesOwner(folder as string), files, unkeptToo)
  if (!id && !unkeptToo) return { unkept }
  try {
    return await run()
  } finally {
    if (id) {
      await settleFilesBefore(id, (left) => asDiscardLeft(repo, top, left))
      changed()
    }
  }
}

/**
 * Which of these files are as a discard leaves them: as Git has them in the index, or gone when Git
 * has none. One an agent wrote while the discard ran is not, nor is one the discard passed over as
 * it had changed already. Git is asked a few times in all, however many there are.
 */
async function asDiscardLeft(repo: Repo, top: string, files: string[]): Promise<Set<string>> {
  const left = new Set<string>()
  const pathOf = new Map(files.map((file) => [relative(top, file).split(sep).join('/'), file]))
  const blobs = new Map<string, string>()
  for (const some of byLength([...pathOf.keys()].map((path) => exactIndexPathspec(path)))) {
    const listed = await gitIn(repo, ['ls-files', '--stage', '-z', '--', ...some])
    if (!listed.ok) return left
    for (const entry of listed.out.split('\0')) {
      const found = /^\d{6} ([0-9a-f]{40,64}) 0\t(.*)$/s.exec(entry)
      if (found) blobs.set(found[2]!, found[1]!)
    }
  }
  const kept: { file: string; blob: string }[] = []
  for (const [path, file] of pathOf) {
    const blob = blobs.get(path)
    const there = await lstat(file).then(() => true, () => false)
    if (!blob) {
      if (!there) left.add(file)
    } else if (there && !file.includes('\n')) kept.push({ file, blob })
  }
  if (!kept.length) return left
  const filters = await disabledFilters(repo, false)
  if (filters === 'failed') return left
  // Named with forward slashes, Git takes the line-ending conversion from the file's own place (with
  // backslashes, or as a --path, it finds none). The index may hold a file as it is, line endings
  // and all, which converting would not give back: either way of reading it will do.
  const input = kept.map(({ file }) => file.split(sep).join('/') + '\n').join('')
  const converted = await gitIn(repo, [...filters, 'hash-object', '--stdin-paths'], undefined, input)
  const asIs = await gitIn(repo, ['hash-object', '--no-filters', '--stdin-paths'], undefined, input)
  const hashes = (run: { ok: boolean; out: string }) => (run.ok ? run.out.split('\n').map((line) => line.trim()) : [])
  const [one, other] = [hashes(converted), hashes(asIs)]
  kept.forEach(({ file, blob }, i) => {
    if (one[i] === blob || other[i] === blob) left.add(file)
  })
  return left
}

/** A command line holds so much (on Windows, some 32,000 characters): what is named goes in as few as fit. */
function byLength(args: string[], most = 20_000): string[][] {
  const runs: string[][] = []
  let length = most
  for (const arg of args) {
    if (length + arg.length + 1 > most) {
      runs.push([])
      length = 0
    }
    runs.at(-1)!.push(arg)
    length += arg.length + 1
  }
  return runs
}
