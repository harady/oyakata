// Sessions in a worktree of their own: a git worktree made for the session,
// on a branch of its own, so several agents can work on one repository side
// by side without stepping on each other's files.
//
// The worktree goes in the same place, and gets the same kind of name and
// branch, as the Claude Code CLI's own (`claude --worktree`):
// `<repository>/.claude/worktrees/<name>`, on the branch `worktree-<name>`.
// A session can also start in a worktree that is there already (made with
// git or by another tool, or another session's); that one is never deleted
// with the session. The git work itself is the main process's; this is what
// it is named and how a session keeps it.

import type { Session } from './index.ts'
import { isPlaceIn } from './place.ts'

/** Where in a repository its worktrees go: where `claude --worktree` puts its own. */
export const WORKTREES_DIR = '.claude/worktrees'

/** The worktree a session runs in. Its folder is the session's `cwd`. */
export interface SessionWorktree {
  /** The repository's main folder, which the worktree was made from. */
  root: string
  /** The worktree's own folder (the session runs in it, or in a folder of it). */
  path: string
  /** Its branch: the one made for it, or the one it was on; '' when on none (a detached HEAD). */
  branch: string
  /** A GitHub issue or pull request a person linked, when the checkout was created or later from the session's menu. */
  githubLink?: string
  /** A pull request a person tied to this session by hand, when the one found by its branch is not the one meant. */
  pullRequest?: number
  /** It was there already, not made for this session: the session never deletes it. */
  existing?: true
  /**
   * Made for this session on a branch that was there already (worked on as it is): the session
   * deletes the worktree with it, never the branch.
   */
  keepsBranch?: true
  /**
   * Made with it, under the same name, in the repositories of its project's other folders (see
   * projectFolders.ts). An existing one's are only worked in: none is deleted with the session.
   */
  others?: OtherWorktree[]
  /**
   * Its name, when its folder is not called so: made side by side with the others, each folder is
   * called as its repository is, in a folder of the name (see worktreeLabel).
   */
  name?: string
  /** The folder it was started from, when that leads into the repository by a link: what was set for the project is kept by that path. */
  openedAt?: string
  /** The project's other folders that lead into the repository by a link. */
  links?: FolderLink[]
}

/** A folder opened through a link, and the `place` in the repository it leads to. */
export interface FolderLink {
  folder: string
  place: string
}

/** What a worktree is called: its name, or else its folder's. */
export function worktreeLabel(tree: Pick<SessionWorktree, 'path' | 'name'>): string {
  return tree.name ?? (tree.path.split(/[\\/]/).filter(Boolean).pop() ?? tree.path)
}

/** A worktree made with a session's own, in another repository of its project. */
export type OtherWorktree = Pick<SessionWorktree, 'root' | 'path' | 'branch' | 'links'>

// Three words for a name, as `claude --worktree` names one it is not given a name for.
const ADJECTIVES = 'bright calm clever eager gentle happy keen lively merry nimble proud quick quiet steady swift tidy vivid warm wise brave'.split(' ')
const VERBS = 'running jumping flying singing dancing climbing drifting gliding hopping humming roaming rolling sailing skating sliding soaring spinning swimming wandering whistling'.split(' ')
const NOUNS = 'fox otter heron badger falcon lynx marten owl panda puffin raven robin salmon seal sparrow swan tiger turtle walrus wren'.split(' ')

/** A new worktree's name: three words, none of `taken`. */
export function worktreeName(taken: readonly string[] = [], random: () => number = Math.random): string {
  const pick = (words: readonly string[]) => words[Math.floor(random() * words.length)]!
  for (let i = 0; i < 50; i++) {
    const name = `${pick(ADJECTIVES)}-${pick(VERBS)}-${pick(NOUNS)}`
    if (!taken.includes(name)) return name
  }
  return `${pick(ADJECTIVES)}-${pick(VERBS)}-${pick(NOUNS)}-${Math.floor(random() * 10000)}`
}

/**
 * The names a new worktree must not take: those of the worktree folder's folders, and those of
 * the branches with the prefix (one kept when its worktree went is taken all the same).
 */
export function takenWorktreeNames(folders: readonly string[], branches: readonly string[], prefix = DEFAULT_BRANCH_PREFIX): string[] {
  return [...folders, ...branches.map((b) => b.trim()).filter((b) => b.startsWith(prefix)).map((b) => b.slice(prefix.length))]
}

/** What a worktree's branch starts with unless set otherwise: as `claude --worktree` names its own. */
export const DEFAULT_BRANCH_PREFIX = 'worktree-'

/** The branch a worktree gets: the prefix, then its name. */
export function worktreeBranch(name: string, prefix = DEFAULT_BRANCH_PREFIX): string {
  return `${prefix}${name}`
}

/**
 * A branch prefix that git takes and that cannot be read as anything else: letters, digits and
 * `. _ - /`, no `..`, `//` or `@{`, not starting with `-`, `.` or `/`, not ending in `.lock`.
 * Empty is allowed (branches named by the name alone). Undefined when not usable.
 */
export function cleanBranchPrefix(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const p = value.trim()
  if (p.length > 40 || !/^[A-Za-z0-9._/-]*$/.test(p)) return undefined
  if (/^[-./]/.test(p) || /\.\.|\/\/|\.lock(\/|$)|\/\./.test(p)) return undefined
  return p
}

/**
 * A name the user typed for a new worktree, made plain (lower case, a hyphen for anything else):
 * "Fix login bug" is fix-login-bug. Undefined when nothing usable is left (then one is chosen).
 */
export function worktreeNameFrom(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined
  const name = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/, '')
  return isWorktreeName(name) ? name : undefined
}

/**
 * A starting point the user picked for a new worktree: a branch by any name git lets one have
 * (main, origin/main, fix/#12, one in any script; see git check-ref-format). Undefined for anything
 * else: what git would read as an option, a revision (`main~1`, `@{-1}`) or a refspec (`+x`, `a:b`).
 */
export function cleanStartingPoint(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const ref = value.trim()
  if (!ref || ref.length > 250 || ref === '@' || /[\p{Cc}\s~^:?*[\\]/u.test(ref)) return undefined
  if (/^[-+/]|(^|\/)\.|\.\.|\/\/|@\{|\.lock(\/|$)|[/.]$/.test(ref)) return undefined
  return ref
}

/** A full or abbreviated Git object ID. The repository checks that it identifies one commit. */
export function cleanCommitId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  return /^[a-f0-9]{4,64}$/i.test(id) ? id.toLowerCase() : undefined
}

/** A worktree name is plain: letters, digits and hyphens, so it is safe as a folder and a branch name. */
export function isWorktreeName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name)
}

/** The canonical address of a GitHub issue or pull request, without tracking or comment links. */
export function githubWorkItem(value: unknown): { url: string; kind: 'issues' | 'pull'; number: string } | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/([1-9]\d{0,14})\/?(?:[?#][^\s]*)?$/i.exec(value.trim())
  if (!match) return undefined
  const [, owner, repo, target, number] = match
  if (!owner || !repo || !number || [owner, repo].some((part) => part === '.' || part === '..')) return undefined
  const kind = target!.toLowerCase() === 'issues' ? 'issues' : 'pull'
  return { url: `https://github.com/${owner}/${repo}/${kind}/${number}`, kind, number }
}

/** What a linked issue or pull request is called: `owner/repo#42`, or its address when it is not one. */
export function githubWorkItemName(url: string): string {
  const [, owner, repo] = githubWorkItem(url)?.url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\//) ?? []
  return owner && repo ? `${owner}/${repo}#${githubWorkItem(url)!.number}` : url
}

/** A session's worktree as stored, or undefined when it is not a usable one. */
export function cleanWorktree(raw: unknown): SessionWorktree | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { root, path, branch, existing, keepsBranch, githubLink, pullRequest, others, name, openedAt, links } = raw as { openedAt?: unknown; links?: unknown; root?: unknown; path?: unknown; branch?: unknown; existing?: unknown; keepsBranch?: unknown; githubLink?: unknown; pullRequest?: unknown; others?: unknown; name?: unknown }
  const folder = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1024 && !/[\0\r\n]/.test(v)
  if (!folder(root) || !folder(path)) return undefined
  // A branch the app made (and may delete) has a plain name. An existing worktree's is only shown:
  // any name git allows, or none.
  if (typeof branch !== 'string') return undefined
  const named = existing === true ? branch.length <= 200 && !/[\u0000-\u001f]/.test(branch) : /^[\w./-]{1,200}$/.test(branch)
  if (!named) return undefined
  const link = githubWorkItem(githubLink)
  const tree: SessionWorktree = { root, path, branch }
  if (link) tree.githubLink = link.url
  if (typeof pullRequest === 'number' && Number.isInteger(pullRequest) && pullRequest > 0 && pullRequest < 10_000_000) tree.pullRequest = pullRequest
  if (existing === true) tree.existing = true
  else if (keepsBranch === true) tree.keepsBranch = true
  if (typeof name === 'string' && isWorktreeName(name)) tree.name = name
  if (folder(openedAt)) tree.openedAt = openedAt
  if (Array.isArray(links)) {
    const clean = links.slice(0, 16).filter((l): l is FolderLink => folder(l?.folder) && folder(l?.place) && isFolderIn(l.place, root)).map((l) => ({ folder: l.folder, place: l.place }))
    if (clean.length) tree.links = clean
  }
  if (Array.isArray(others)) {
    const clean = others.slice(0, 16).map(cleanWorktree).filter((o) => o !== undefined).map((o) => ({ root: o.root, path: o.path, branch: o.branch, ...(o.links ? { links: o.links } : {}) }))
    if (clean.length) tree.others = clean
  }
  return tree
}

/** Whether `folder` is `parent` or a folder in it (leaning to yes; never on another machine: see place.ts). */
export function isFolderIn(folder: string, parent: string): boolean {
  return isPlaceIn(folder, parent)
}

/**
 * A folder's real place, for what is about to be deleted. Undefined: it has none to compare (it is
 * not there, or is on another machine), so its path is compared. Null: it may have one, but it is
 * not known, so what it could be in is not deleted.
 */
export type PlaceToldOf = (folder: string) => string | null | undefined

const othersWorkIn = (path: string, sessions: readonly Pick<Session, 'id' | 'cwd'>[], id: string, placeOf?: PlaceToldOf): boolean | null =>
  isWorkedIn(path, sessions.filter((s) => s.id !== id).map((s) => s.cwd), placeOf)

/**
 * Whether one of these folders, of other sessions, is in a worktree, also when it was opened by
 * another path (a link); null when that is not known.
 */
export function isWorkedIn(path: string, folders: readonly string[], placeOf?: PlaceToldOf): boolean | null {
  const own = placeOf?.(path)
  const others = folders.map((cwd) => ({ cwd, place: placeOf?.(cwd) }))
  if (others.some((s) => isFolderIn(s.cwd, path) || (own !== null && s.place !== null && isFolderIn(s.place ?? s.cwd, own ?? path)))) return true
  // One that is not there, or on another machine, is not in it by another name.
  const unsure = own === null ? others.some((s) => s.place !== undefined) : own !== undefined && others.some((s) => s.place === null)
  return unsure ? null : false
}

/**
 * The worktree that removing `session` deletes with it: the one made for it, unless another
 * session (handed off from it, or started in its folder) still works in it. Null when none,
 * and for a worktree that was there already. Without `placeOf`, a session that opened the worktree
 * through a link is not seen.
 */
export function worktreeToDelete(sessions: readonly Pick<Session, 'id' | 'cwd' | 'worktree'>[], session: Pick<Session, 'id' | 'cwd' | 'worktree'>, placeOf?: PlaceToldOf): SessionWorktree | null {
  const tree = session.worktree
  if (!tree || tree.existing) return null
  return othersWorkIn(tree.path, sessions, session.id, placeOf) === false ? tree : null
}

/**
 * All the worktrees that removing `session` deletes with it, its own last: those made with it go
 * with it, but for one another session works in. None when its own stays.
 */
export function worktreesToDelete(sessions: readonly Pick<Session, 'id' | 'cwd' | 'worktree'>[], session: Pick<Session, 'id' | 'cwd' | 'worktree'>, placeOf?: PlaceToldOf): SessionWorktree[] {
  const tree = worktreeToDelete(sessions, session, placeOf)
  if (!tree) return []
  const others = (tree.others ?? []).filter((o) => othersWorkIn(o.path, sessions, session.id, placeOf) === false)
  return [...others, tree]
}

/**
 * Of the worktrees that removing `session` would delete, those that stay only because it is not
 * known whether another session works in them. When its own stays, all do, and only it is told of.
 */
export function worktreesNotTold(sessions: readonly Pick<Session, 'id' | 'cwd' | 'worktree'>[], session: Pick<Session, 'id' | 'cwd' | 'worktree'>, placeOf?: PlaceToldOf): SessionWorktree[] {
  const tree = session.worktree
  if (!tree || tree.existing) return []
  const notTold = (path: string) => othersWorkIn(path, sessions, session.id, placeOf) === null
  if (notTold(tree.path)) return [tree]
  return worktreeToDelete(sessions, session, placeOf) ? (tree.others ?? []).filter((o) => notTold(o.path)) : []
}

/**
 * A worktree found there already, with those another session had made with it: one more session in it
 * works on the same change, so in the same worktrees of the other repositories, not in their main folders.
 * What was set for the project is found as it is for that one.
 */
export function withWorktreesMadeWith(found: SessionWorktree, sessions: readonly Pick<Session, 'worktree'>[]): SessionWorktree {
  const same = sessions.flatMap(({ worktree: w }) => (w && w.branch === found.branch && isFolderIn(w.path, found.path) && isFolderIn(found.path, w.path) ? [w] : []))
  const others = same.find((w) => w.others)?.others
  const openedAt = same.find((w) => w.openedAt)?.openedAt
  return openedAt || others ? { ...found, ...(openedAt ? { openedAt } : {}), ...(others ? { others } : {}) } : found
}

/** `folder`, which is `from` or in it, at the same place in `to`. */
export function sameFolderIn(folder: string, from: string, to: string): string {
  const inside = folder.slice(from.replace(/[\\/]+$/, '').length).replace(/^[\\/]+|[\\/]+$/g, '')
  if (!inside) return to
  const sep = to.includes('\\') ? '\\' : '/'
  return `${to.replace(/[\\/]+$/, '')}${sep}${inside.replace(/[\\/]+/g, sep)}`
}

/**
 * The folder a session belongs to as a project: for one in a worktree, the same folder in the
 * repository's main folder (its root, or the folder of it the session is in), so it is listed
 * with the sessions there; else its own.
 */
export function projectFolder(session: Pick<Session, 'cwd' | 'worktree'>): string {
  const tree = session.worktree
  if (!tree) return session.cwd
  return isFolderIn(session.cwd, tree.path) ? sameFolderIn(session.cwd, tree.path, tree.root) : tree.root
}

/**
 * The folder a person is asked to trust for a session: for one in a worktree made for it, the
 * repository's, as the next session gets another worktree of the same files and would ask again.
 */
export function folderToTrust(session: Pick<Session, 'cwd' | 'worktree'>): string {
  return session.worktree && !session.worktree.existing ? projectFolder(session) : session.cwd
}
