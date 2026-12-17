// Links in a folder about to be deleted that lead out of it.
//
// On Windows, what deletes a folder may go through a junction and delete what is in the folder it leads
// to, wherever that is. Git does (`git worktree remove`, found with 2.53; git-for-windows/git#6545), and
// so does Node's `rmSync` as Electron 45 builds it; `rm` of `node:fs/promises` takes the link alone.
// A worktree whose `node_modules` leads to that of another checkout is common. So such links are taken
// away before git deletes a worktree, and put back when it was not deleted.

import { lstat, readdir, readlink, stat, symlink, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export interface OutsideLink {
  path: string
  /** Null for a drive mounted in the folder: it is not a link that can be taken away and put back. */
  target: string | null
}

/** A link could not be taken away, so deleting the folder would delete what it leads to. */
export class LinkHeld extends Error {
  readonly path: string
  constructor(path: string) {
    super(`The link ${path} could not be taken away.`)
    this.path = path
  }
}

/** Read together: one by one, a worktree with its packages takes seconds. */
const FOLDERS_AT_ONCE = 64

const inside = (folder: string, path: string): boolean => {
  const way = process.platform === 'win32' ? relative(folder.toLowerCase(), path.toLowerCase()) : relative(folder, path)
  return !isAbsolute(way) && way !== '..' && !/^\.\.[\\/]/.test(way)
}

/**
 * The links to folders outside `folder`, at any depth. Links to a file are left out: only the link
 * goes with them. Throws when a folder in it cannot be read, as a link in there would go unseen.
 */
export async function outsideLinks(folder: string): Promise<OutsideLink[]> {
  const root = resolve(folder)
  const links: OutsideLink[] = []
  const left = [root]
  const look = async (at: string): Promise<void> => {
    const entries = await readdir(at, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    for (const entry of entries) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) left.push(path)
      if (!entry.isSymbolicLink()) continue
      const to = await readlink(path).catch(() => null)
      if (to === null) {
        // Windows marks other things the same way: a folder kept online, a drive mounted here.
        const [own, held] = await Promise.all([lstat(path).catch(() => null), stat(path).catch(() => null)])
        if (!own?.isDirectory()) continue
        if (held && held.dev !== (await stat(root)).dev) links.push({ path, target: null })
        else left.push(path)
        continue
      }
      const target = resolve(dirname(path), to)
      if (inside(root, target) || (await stat(path).catch(() => null))?.isFile()) continue
      links.push({ path, target })
    }
  }
  while (left.length) await Promise.all(left.splice(-FOLDERS_AT_ONCE).map(look))
  return links
}

/** Takes the links away, never what they lead to. All or none: when one stays, the others are put back. */
export async function takeLinksAway(links: readonly OutsideLink[], takeAway: (path: string) => Promise<void> = unlink): Promise<void> {
  const gone: OutsideLink[] = []
  for (const link of links) {
    try {
      if (link.target === null) throw new Error('A drive is mounted there.')
      await takeAway(link.path)
      gone.push(link)
    } catch {
      await putLinksBack(gone)
      throw new LinkHeld(link.path)
    }
  }
}

/** On another computer, or anywhere else but in a folder of a drive. */
const NOT_ON_A_DRIVE = /^\\\\(?!\?\\[a-z]:)/i

/**
 * Puts links back where their folder is still there: as junctions, which anyone may make. One to
 * another computer as a symbolic link: a junction to there is made without an error, but leads nowhere.
 */
export async function putLinksBack(links: readonly OutsideLink[]): Promise<void> {
  for (const { path, target } of links) if (target !== null) await symlink(target, path, NOT_ON_A_DRIVE.test(target) ? 'dir' : 'junction').catch(() => {})
}
