// Conflict markers left in a file. Git takes a file with them as resolved once it is staged, and
// commits it so. Only files that clashed in what is going on now are looked at: one that holds
// such lines for another reason (a guide about them, a test's data) is not asked about.

import { gitIn, type Repo } from './changes'

/** A line Git writes around the two sides. Its `=======` alone also underlines a title, so it is not enough. */
const MARK = '^(<{7,}|>{7,}|[|]{7,})([[:space:]]|$)'

const pathsOf = (out: string): string[] => [...new Set(out.split('\0').flatMap((row) => {
  const tab = row.indexOf('\t')
  return tab < 0 ? [] : [row.slice(tab + 1)]
}))]

/**
 * The files that clash now, and those that did and were staged since, by anyone. Git goes on naming
 * the latter after they are committed, until it writes the index anew (a switch, a reset, the next
 * merge): what is committed already has to be left out by whoever asks.
 */
export async function clashed(repo: Repo): Promise<{ now: string[]; staged: string[] }> {
  const [now, staged] = await Promise.all([gitIn(repo, ['ls-files', '--unmerged', '-z']), gitIn(repo, ['ls-files', '--resolve-undo', '-z'])])
  return { now: now.ok ? pathsOf(now.out) : [], staged: staged.ok ? pathsOf(staged.out) : [] }
}

/** Those of `paths` with a marker left: in the folder, as staged, or as last committed. None when they cannot be read: nothing is held up for that. */
export async function withMarks(repo: Repo, paths: readonly string[], where: 'folder' | 'staged' | 'committed' = 'folder'): Promise<string[]> {
  if (!paths.length) return []
  const found = await gitIn(repo, ['grep', ...(where === 'staged' ? ['--cached'] : []), '--no-recurse-submodules', '--no-color', '-I', '-l', '-z', '-E', '-e', MARK,
    ...(where === 'committed' ? ['HEAD'] : []), '--', ...paths.map((path) => `:(top,literal)${path}`)])
  // A commit's files are named with it: "HEAD:docs/guide.md".
  return found.ok ? found.out.split('\0').filter(Boolean).map((name) => where === 'committed' ? name.slice('HEAD:'.length) : name) : []
}

/** What was staged with its markers because the person said so, by its text: not asked about again for it. */
const meant = new Set<string>()

async function stagedText(repo: Repo, path: string): Promise<string | null> {
  const found = await gitIn(repo, ['rev-parse', '--verify', '--quiet', `:0:${path}`])
  return found.ok ? JSON.stringify([repo.gitDir, path, found.out.trim()]) : null
}

export async function rememberMeant(repo: Repo, path: string): Promise<void> {
  const text = await stagedText(repo, path)
  if (text) meant.add(text)
}

/** The files a commit now would take in with markers nobody said yes to. */
export async function marksToCommit(repo: Repo): Promise<string[]> {
  const { staged } = await clashed(repo)
  if (!staged.length) return []
  const changed = await gitIn(repo, ['diff', '--cached', '--name-only', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', 'HEAD', '--'])
  const taken = new Set(changed.ok ? changed.out.split('\0') : [])
  const files = await withMarks(repo, staged.filter((path) => taken.has(path)), 'staged')
  const asked = await Promise.all(files.map(async (path) => meant.has(await stagedText(repo, path) ?? '')))
  return files.filter((_, i) => !asked[i])
}

/**
 * Whether a commit of `paths` as they are in the folder would take in markers of a clash. A file that
 * clashes now holds up every commit. One staged since counts only when it is among them, and not when
 * its markers are in the last commit already: they were meant.
 */
export async function marksInFolder(repo: Repo, paths: readonly string[]): Promise<boolean> {
  const { now, staged } = await clashed(repo)
  if ((await withMarks(repo, now)).length) return true
  const marked = await withMarks(repo, staged.filter((path) => paths.includes(path)))
  const committed = new Set(await withMarks(repo, marked, 'committed'))
  return marked.some((path) => !committed.has(path))
}
