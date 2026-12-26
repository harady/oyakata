import { createHash } from 'node:crypto'
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { gitFailureLines } from '@oyakata/core'
import { branchChanges, folderOk, gitIn, repoOf, type Repo } from './changes'
import { marksInFolder } from './conflictMarks'
import { commitStamp } from './phoneStamp'
import { submodulesToPush } from './submodulesToPush'
import { signingOf, signingRefusal } from './commitSigning'
import { heldWhile } from './folderHold'
import { checkoutWorkersFlags, git, repositoryRoot, sameFolder, type GitResult, type GitRun } from './worktrees'
import { sshWithoutQuestions } from './gitClone'
import { linkFromPush } from './pushLink'
import { surelyNotGitHub } from './githubName'
import { createGitHubPullRequest, createGitHubRepository, prepareGitHubPullRequest, repositoryOwner } from './pullRequests'
import { pullRequestTemplate } from './pullRequestTemplate'
import { repositoryTrusted, TRUST_FIRST } from './folderTrust'
import { askTrust, trustFirst } from './trustFirst'
import type { NeedsTrust, UpdateBranchResult, ChangesPublishState, CommitEverything, CheckoutBranches, BlockedSwitch, SwitchBranchResult, HistoryChange, PublishResult, UndoCommit, PushResult, PullRequestDraft, PullRequestDraftResult, PullRequestMade, RepositoryDraft, RepositoryDraftResult } from '../shared/api'

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const active = new Set<string>()
export const failed = (error: string): { ok: false; error: string } => ({ ok: false, error })
export const stale = () => failed('The branch or its changes changed. Review the current state and try again.')
export const hash = (...fields: (string | null)[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')

/** Git's own words, to go with the app's sentence. */
const detailOf = (output: string): { detail?: string } => {
  const detail = gitFailureLines(output)
  return detail ? { detail } : {}
}

async function writeGit(repo: Repo, args: string[], input?: string, timeout = 120_000, stoppable?: Pick<GitRun, 'started' | 'output' | 'env'>, settings: readonly string[] = []): Promise<GitResult> {
  // The question was put before this (see inTrusted): nothing is written without its answer.
  if (!(await repositoryTrusted(repo.top))) return { ok: false, out: '', err: TRUST_FIRST }
  return git(repo.top, [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.top}`, ...settings, ...args], timeout, input, { optional: true, ...stoppable })
}

/**
 * A push or a commit may wait this long. Its hooks (a repository's tests) can take minutes, so it is
 * not cut off at the two minutes of other writes; the person can stop it (stopChangesPush).
 */
const LONG_WRITE_MS = 30 * 60_000
/** Where nothing shows how long it runs nor stops it (the phone, a repository being created): as other writes. */
export const SHORT_WRITE_MS = 120_000
/** The push or commit under way in each repository, by its Git folder: how to stop it, when it began, and the last line it wrote. */
const pushes = new Map<string, { stop: () => void; began: number; last: string; keyWindow?: true }>()
const pushKey = (repo: Repo) => (process.platform === 'win32' ? repo.gitDir.toLowerCase() : repo.gitDir)

/**
 * A push or commit, followed (changesPushProgress) and stoppable (stopChangesPush) while it runs.
 * `keyWindow`: a window of gpg may ask for the key's passphrase meanwhile.
 */
async function followedWrite(repo: Repo, args: string[], input: string | undefined, timeout: number, env?: Record<string, string>, keyWindow = false): Promise<GitResult> {
  const key = pushKey(repo)
  const write = { stop: () => {}, began: Date.now(), last: '', ...(keyWindow ? { keyWindow: true as const } : {}) }
  try {
    return await writeGit(repo, args, input, timeout, {
      started: (stop) => pushes.set(key, Object.assign(write, { stop })),
      output: (text) => {
        const line = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).pop()
        if (line) write.last = line.slice(0, 300)
      },
      ...(env ? { env } : {}),
    })
  } finally {
    pushes.delete(key)
  }
}

/** Stops the push or commit under way in a session's folder, with its hooks. False when none runs there. */
export async function stopChangesPush(folder: unknown): Promise<boolean> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  const push = repo && pushes.get(pushKey(repo))
  if (!push) return false
  push.stop()
  return true
}

/**
 * How long the push or commit under way in a session's folder has run, and the last line it (or a hook
 * of it) wrote. `keyWindow`: a commit signed with GPG, whose passphrase gpg may be asking for in a window.
 */
export async function changesPushProgress(folder: unknown): Promise<{ seconds: number; last: string; keyWindow?: true } | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  const push = repo && pushes.get(pushKey(repo))
  return push ? { seconds: Math.floor((Date.now() - push.began) / 1000), last: push.last, ...(push.keyWindow ? { keyWindow: true as const } : {}) } : null
}

async function headOf(repo: Repo): Promise<{ branch: string; oid: string } | null> {
  const [ref, commit] = await Promise.all([
    gitIn(repo, ['symbolic-ref', '--quiet', 'HEAD']),
    gitIn(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']),
  ])
  const head = ref.out.trimEnd()
  const oid = commit.out.trim()
  return ref.ok && head.startsWith('refs/heads/') ? { branch: head.slice(11), oid: OID.test(oid) ? oid : '' } : null
}

async function stagedOf(repo: Repo) {
  const out = await readStaged(repo)
  return 'failure' in out ? null : out
}

async function readStaged(repo: Repo): Promise<{ fingerprint: string; files: string[] } | { failure: string }> {
  const out = await gitIn(repo, ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', '--'])
  if (!out.ok) return { failure: out.err }
  const fields = out.out.split('\0')
  return { fingerprint: out.out, files: fields.filter((_, i) => i % 2 === 1) }
}

async function writeInProgress(repo: Repo): Promise<boolean> {
  const markers = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
  const existing = await Promise.all(markers.map((name) => lstat(join(repo.gitDir, name)).then(() => true, () => false)))
  return existing.some(Boolean)
}

function githubName(path: string): string | undefined {
  const name = /^\/?([\w.-]+\/[\w.-]+)\/?$/.exec(path.replace(/\.git\/?$/, ''))?.[1]
  return name && name.split('/').every((part) => part !== '.' && part !== '..') ? name : undefined
}

function safeEndpoint(raw: string): { display: string; github?: string } | null {
  if (!raw || /[\x00-\x1f\x7f]/.test(raw) || raw.startsWith('-') || raw.includes('::')) return null
  const web = /^(https?|ssh|git|file):\/\//i.test(raw)
  const scp = /^([a-z0-9._-]+@)?([a-z0-9.-]+):([^\\].*)$/i.exec(raw)
  if (web) {
    try {
      const url = new URL(raw)
      const github = url.hostname.toLowerCase() === 'github.com' && !url.port && !url.search && !url.hash
        ? githubName(url.pathname) : undefined
      url.username = ''
      url.password = ''
      url.search = ''
      url.hash = ''
      return { display: url.toString(), github }
    } catch {
      return null
    }
  }
  if (!isAbsolute(raw) && scp) {
    const [, , host, path] = scp
    const github = host?.toLowerCase() === 'github.com' ? githubName(path ?? '') : undefined
    return { display: `${host}:${path}`, github }
  }
  // Explicit local paths only; Git transports installed as arbitrary helpers are not used.
  if (raw.includes('://') || (!isAbsolute(raw) && /^[^/\\]+:/.test(raw))) return null
  return { display: raw }
}

async function originOf(repo: Repo) {
  const result = await gitIn(repo, ['remote', 'get-url', '--push', '--all', 'origin'])
  const urls = result.out.replace(/\r?\n$/, '').split(/\r?\n/)
  const raw = urls[0] ?? ''
  const endpoint = urls.length === 1 && result.ok ? safeEndpoint(raw) : null
  // Pull reads from the fetch address, which may differ from the push one: bind both.
  const fetchResult = await gitIn(repo, ['remote', 'get-url', '--all', 'origin'])
  const fetchRaw = fetchResult.out.replace(/\r?\n$/, '')
  const fetchOk = fetchResult.ok && !fetchRaw.includes('\n') && safeEndpoint(fetchRaw) !== null
  return endpoint ? { raw, fetchRaw: fetchOk ? fetchRaw : null, ...endpoint } : null
}

export async function snapshot(repo: Repo) {
  const [head, index, origin, occupied] = await Promise.all([headOf(repo), stagedOf(repo), originOf(repo), writeInProgress(repo)])
  if (!head) return null
  const revision = hash(repo.top, head.branch, head.oid, origin?.raw ?? null, origin?.fetchRaw ?? null)
  return { head, index, origin, occupied, revision }
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof snapshot>>>

/** A fork alone could mean someone else pushed. Require this branch's own log to show the
 * remote tip being replaced by an amend or rebase, followed only by further local work. */
async function rewroteTip(repo: Repo, head: Snapshot['head'], expected: string): Promise<boolean> {
  const log = await gitIn(repo, ['reflog', 'show', '-n', '101', '--format=%H%x00%gs', `refs/heads/${head.branch}`, '--'])
  if (!log.ok) return false
  const rows = log.out.trimEnd().split('\n')
  if (!rows[0]?.startsWith(head.oid + '\0')) return false
  for (let i = 0; i + 1 < rows.length; i++) {
    const action = rows[i]!.split('\0')[1] ?? ''
    const rewrite = /^(commit \(amend\)|rebase(?: -i)? \(finish\)):/.test(action)
    if (rows[i + 1]!.startsWith(expected + '\0')) return rewrite
    if (!rewrite && !action.startsWith('commit:')) return false
  }
  return false
}

/** The last commit, when it was made here and no remote is known to have it: only then is it changed or taken back. */
async function unpublishedTip(repo: Repo, { head, origin }: Snapshot): Promise<{ author: string; subject: string; remotes: boolean } | null> {
  const [remotes, published, shallow, log, fetch] = await Promise.all([
    gitIn(repo, ['remote']),
    gitIn(repo, ['for-each-ref', '--count=1', `--contains=${head.oid}`, '--format=%(refname)', 'refs/remotes/']),
    gitIn(repo, ['rev-parse', '--is-shallow-repository']),
    gitIn(repo, ['reflog', 'show', '-n', '101', '--format=%H%x00%gs%x00%an%x00%s', `refs/heads/${head.branch}`, '--']),
    gitIn(repo, ['config', '--get-all', 'remote.origin.fetch']),
  ])
  if (!remotes.ok || !published.ok || published.out.trim() || !shallow.ok || shallow.out.trim() !== 'false' || !log.ok) return null
  // A fork's pull request can be fetched directly into a local branch, with no tracking ref. The commit
  // may be the tip again after a later one was taken back, so the entry that made it is looked for.
  const rows = log.out.trimEnd().split('\n').map((row) => row.split('\0'))
  const made = rows.find(([oid, entry]) => oid === head.oid && /^(?:commit(?: \((?:initial|amend|merge)\))?:|merge .+: Merge made by )/.test(entry ?? ''))
  if (rows[0]?.[0] !== head.oid || !made) return null
  if (remotes.out.trim()) {
    // A single-branch clone can push a new branch without recording it. Accept only a
    // known mapping for this branch, without exclusions or ambiguous destinations.
    const mapping = fetch.out.trimEnd().replace(/^\+/, '')
    if (!origin || origin.fetchRaw !== origin.raw || !fetch.ok ||
        (mapping !== 'refs/heads/*:refs/remotes/origin/*' && mapping !== `refs/heads/${head.branch}:refs/remotes/origin/${head.branch}`)) return null
  }
  return { author: made[2]?.slice(0, 80) ?? '', subject: made[3]?.slice(0, 160) ?? '', remotes: !!remotes.out.trim() }
}

/** Only an explicitly opened dialog asks for a rewrite. Never run this on panel refresh.
 * 'default-unknown': nothing else is against amending, but this may be origin's default branch. */
async function historyOf(repo: Repo, state: Snapshot, action: 'commit' | 'push'): Promise<HistoryChange | 'default-unknown' | undefined> {
  const { head, origin, index, revision } = state
  if (!head.oid || state.occupied || !index || /^(main|master|HEAD)$/i.test(head.branch)) return
  const base = await gitIn(repo, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
  const tracking = `refs/remotes/origin/${head.branch}`
  if (base.ok && base.out.trimEnd().toLowerCase() === tracking.toLowerCase()) return
  if (action === 'commit') {
    const [initial, tip] = await Promise.all([gitIn(repo, ['config', '--get', 'init.defaultBranch']), unpublishedTip(repo, state)])
    if (initial.out.trim() === head.branch || !tip) return
    if (tip.remotes && !base.ok) {
      // Status 1: not recorded, as in a repository made here and pushed. Origin's main or master is then
      // taken for the default, and this branch, which is neither, for another one.
      if (base.code !== 1) return
      const usual = await gitIn(repo, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes/origin/main', 'refs/remotes/origin/master'])
      if (!usual.ok) return
      if (!usual.out.trim()) return 'default-unknown'
    }
    return { kind: 'amend', head: head.oid, revision: hash('amend', revision, index.fingerprint), author: tip.author, subject: tip.subject }
  }
  if (!origin || origin.fetchRaw !== origin.raw) return
  const tip = await gitIn(repo, ['show-ref', '--verify', '--hash', tracking])
  const expected = tip.out.trim()
  if (!tip.ok || !OID.test(expected) || expected === head.oid) return
  const counts = await gitIn(repo, ['rev-list', '--left-right', '--count', `${expected}...${head.oid}`, '--'])
  const [replaced, ahead] = counts.out.trim().split(/\s+/).map(Number)
  if (!counts.ok || !replaced || !ahead || !await rewroteTip(repo, head, expected)) return
  // In a trusted folder, origin says whether the branch was rewritten or moved on.
  if (!(await repositoryTrusted(repo.top))) return
  // The default can change on the server independently of origin/HEAD. Never guess its name.
  const refs = await writeGit(repo, ['-c', 'protocol.ext.allow=never', 'ls-remote', '--symref', '--', 'origin', 'HEAD', `refs/heads/${head.branch}`], undefined, 10_000)
  const currentDefault = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(refs.out)?.[1]
  if (!refs.ok || !currentDefault || currentDefault.toLowerCase() === head.branch.toLowerCase() ||
      !refs.out.split(/\r?\n/).includes(`${expected}\trefs/heads/${head.branch}`)) return
  return { kind: 'lease', head: head.oid, expected, replaced, revision: hash('lease', revision, expected) }
}

/** The last commit, to be taken back: on any branch, main too, as nothing of it has left this repository. Not a merge, nor the first commit. */
async function undoOf(repo: Repo, state: Snapshot): Promise<UndoCommit & { parent: string } | undefined> {
  const { head } = state
  if (!head.oid || head.branch === 'HEAD' || state.occupied || !state.index) return
  const [tip, commit] = await Promise.all([unpublishedTip(repo, state), gitIn(repo, ['show', '-s', '--format=%P%x00%B', head.oid, '--'])])
  const [parent = '', message = ''] = commit.out.split('\0')
  if (!tip || !commit.ok || !OID.test(parent)) return
  return { revision: hash('undo', state.revision), head: head.oid, subject: tip.subject, message: message.trim(), parent }
}

/** The last commit is taken back as `git reset --soft` does: the files and what is staged stay as they are. */
export function undoLastCommit(folder: unknown, revision: unknown): Promise<PublishResult> {
  return inTrusted(folder, async (repo): Promise<PublishResult> => {
    const state = await snapshot(repo)
    const undo = state && await undoOf(repo, state)
    if (!undo || undo.revision !== revision) return stale()
    // Only from the commit that was shown: Git refuses when the branch has moved on meanwhile.
    const done = await writeGit(repo, ['update-ref', '-m', 'reset: moving to HEAD~1', 'HEAD', undo.parent, undo.head])
    if (done.ok) return { ok: true }
    return { ...failed('Git could not undo the last commit.'), ...detailOf(done.err) }
  })
}

/** Every path of the files, a moved one's old one too. */
const pathsOf = (files: CommitEverything['files']): string[] => [...new Set(files.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])))]

/** The submodules with changes to files of theirs, or new ones, that are not committed in them, whichever commit they are at; null when Git cannot tell. */
async function changedInside(repo: Repo): Promise<string[] | null> {
  if (!await lstat(join(repo.top, '.gitmodules')).catch(() => null)) return []
  const out = await gitIn(repo, ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=normal'])
  if (!out.ok || out.partial) return null
  // "1 .M SCM. <three modes> <two ids> <path>": M in the third place of the submodule's field is a file changed in it, U in the fourth a new one.
  return out.out.split('\0').flatMap((entry) => /^1 \S\S S.(?:M.|.U) (?:\S+ ){5}([^]+)$/.exec(entry)?.[1] ?? [])
}

/** All the changes of a checkout, or why they are not offered as one commit: only what the person can look through is. */
async function everythingIn(repo: Repo, folder: unknown, revision: string): Promise<CommitEverything | 'conflict' | 'unlisted' | 'submodules'> {
  const { uncommitted, more, unread, untrusted } = await branchChanges(folder)
  if (unread || untrusted || more || !uncommitted.length) return 'unlisted'
  const submodules = await changedInside(repo)
  if (!submodules) return 'unlisted'
  const taken = uncommitted.filter((f) => !f.insideOnly)
  if (!taken.length) return 'submodules'
  const files = taken.map((f) => ({ path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}), ...(f.untracked || f.created ? { isNew: true as const } : {}) }))
  if (await marksInFolder(repo, pathsOf(files))) return 'conflict'
  return { files, revision: hash('everything', revision, await commitStamp(repo.top, taken, false)), ...(submodules.length ? { submodules } : {}) }
}

// A missing or unreadable origin is not enough. Another remote may already be in use.
async function noRemotes(repo: Repo): Promise<boolean> {
  const listed = await gitIn(repo, ['remote'])
  return listed.ok && !listed.out.trim()
}

export async function changesPublishState(folder: unknown, dialog?: unknown): Promise<ChangesPublishState | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  const state = repo && await snapshot(repo)
  if (!state) return null
  const { head, index, origin, occupied, revision } = state
  const where = await positionOf(repo, head)
  // Whether anything is uncommitted is not told: no next step is offered from a guess.
  if (!where) return null
  // A file that clashes (a stash put back does that with no merge going on) is among the staged ones to Git, which then refuses every commit.
  const clashes = dialog === 'commit' && !occupied && !!index && / U\0/.test(index.fingerprint)
  const [history, undo, toPush] = await Promise.all([
    (dialog === 'commit' && !clashes) || (dialog === 'push' && where.ahead && where.behind) ? historyOf(repo, state, dialog) : undefined,
    dialog === 'commit' && !clashes ? undoOf(repo, state) : undefined,
    dialog === 'push' && head.oid ? submodulesToPush(repo, head.oid) : [],
  ])
  const all = clashes ? 'conflict' : dialog === 'commit' && !occupied && index && !index.files.length ? await everythingIn(repo, folder, revision) : undefined
  const everything = where.dirty || all === 'submodules' ? all : undefined
  const alone = !origin && await noRemotes(repo)
  return {
    branch: head.branch,
    revision,
    staged: index?.files ?? [],
    noRemotes: alone,
    ...(alone || (origin && surelyNotGitHub(origin.raw)) ? { notOnGitHub: true as const } : {}),
    commitRevision: !occupied && !clashes && index?.files.length ? hash(revision, index.fingerprint) : undefined,
    ...(typeof everything === 'string' ? { notEverything: everything } : everything ? { everything } : {}),
    ...(history === 'default-unknown' ? { defaultUnknown: true as const } : { history }),
    ...(toPush.length ? { submodulesToPush: toPush } : {}),
    ...(undo ? { undo: { revision: undo.revision, head: undo.head, subject: undo.subject, message: undo.message } } : {}),
    origin: head.oid ? origin?.display : undefined,
    github: head.oid ? origin?.github : undefined,
    ...where,
  }
}

/** How far this branch is from origin's copy of it, as last fetched. */
export async function aheadOf(repo: Repo, head: { branch: string; oid: string }): Promise<{ ahead: number; behind: number }> {
  const [counts, unpublished] = await Promise.all([
    gitIn(repo, ['rev-list', '--left-right', '--count', `refs/remotes/origin/${head.branch}...HEAD`, '--']),
    gitIn(repo, ['rev-list', '--count', 'HEAD', '--not', '--remotes=origin', '--']),
  ])
  const [behind = 0, ahead = 0] = counts.ok ? counts.out.trim().split(/\s+/).map(Number) : []
  // With no copy of the branch on origin yet, everything origin has no ref for is still to push.
  const unsent = Number(unpublished.out.trim())
  return {
    ahead: head.oid ? (counts.ok ? ahead : Number.isFinite(unsent) ? unsent : 0) : 0,
    behind: counts.ok ? behind : 0,
  }
}

/** Whether anything is uncommitted, how far this branch is from origin's copy of it, and whether it is the default branch. */
export async function positionOf(repo: Repo, head: { branch: string; oid: string }) {
  const [status, distance, base] = await Promise.all([
    // No --ignore-submodules: it would replace what the repository's own settings say of its submodules.
    gitIn(repo, ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=normal']),
    aheadOf(repo, head),
    gitIn(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']),
  ])
  if (!status.ok || (status.partial && !status.out)) return null
  const defaultName = base.ok ? base.out.trim().replace(/^origin\//, '') : ''
  return {
    // What changed inside a submodule is not for a commit here: only another commit of it is ("SC..").
    dirty: status.out.split('\0').some((entry) => entry && !/^1 \.M S\./.test(entry)),
    ...distance,
    isDefault: defaultName ? defaultName === head.branch : head.branch === 'main' || head.branch === 'master',
  }
}

/** `owner/name` of the checkout's origin when that is on GitHub, whatever is checked out. */
export async function githubRepositoryOf(folder: unknown): Promise<string | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  return (repo && (await originOf(repo))?.github) ?? null
}

export async function inCheckout<T>(folder: unknown, work: (repo: Repo) => Promise<T>): Promise<T | { ok: false; error: string }> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  if (!repo) return failed('There is no Git checkout for this session.')
  const key = process.platform === 'win32' ? repo.gitDir.toLowerCase() : repo.gitDir
  if (active.has(key)) return failed('A Git operation is already running here.')
  active.add(key)
  try {
    return await work(repo)
  } finally {
    active.delete(key)
  }
}

/** The same, once the person trusts the folder. */
async function inTrusted<T>(folder: unknown, work: (repo: Repo) => Promise<T>): Promise<T | { ok: false; error: string; trust?: string }> {
  return inCheckout<T | NeedsTrust>(folder, async (repo) => (await trustFirst(repo.top)) ?? work(repo))
}

export function commitStagedChanges(folder: unknown, revision: unknown, message: unknown): Promise<PublishResult> {
  if (typeof message !== 'string' || !message.trim() || message.includes('\0') || message.length > 16000) {
    return Promise.resolve(failed('Write a commit message.'))
  }
  return inTrusted(folder, async (repo): Promise<PublishResult> => {
    const state = await snapshot(repo)
    if (!state || state.occupied || !state.index?.files.length || hash(state.revision, state.index.fingerprint) !== revision) return stale()
    return commitIndex(repo, message, false)
  })
}

/** Commits every change as the person was shown them, with nothing staged then or now. */
export async function commitAllChanges(folder: unknown, revision: unknown, message: unknown): Promise<PublishResult> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  const asked = repo && await trustFirst(repo.top)
  if (asked) return asked
  const state = repo && await snapshot(repo)
  if (!repo || !state || state.occupied || !state.index || state.index.files.length) return stale()
  const now = await everythingIn(repo, folder, state.revision)
  if (typeof now === 'string' || now.revision !== revision) return stale()
  return commitEverything(folder, message, pathsOf(now.files))
}

/** Stages the given changed files (every path of them, a moved file's old one too) and commits them as one (the hooks run as they do for any commit). */
export function commitEverything(folder: unknown, message: unknown, paths: readonly string[], timeout = LONG_WRITE_MS): Promise<PublishResult> {
  return inTrusted(folder, async (repo) => {
    const state = await snapshot(repo)
    if (!state || state.occupied) return stale()
    return stageAndCommit(repo, message, paths, timeout)
  })
}

async function stageAndCommit(repo: Repo, message: unknown, paths: readonly string[], timeout = LONG_WRITE_MS): Promise<PublishResult> {
  if (typeof message !== 'string' || !message.trim() || message.includes('\0') || message.length > 16000) {
    return failed('Write a commit message.')
  }
  // A stash put back can clash with no merge going on: its conflict markers are not committed from here.
  if (await marksInFolder(repo, paths)) return failed('A file still has conflict markers, so nothing was committed. Resolve them, or commit the file as it is, on the computer.')
  const index = join(repo.gitDir, 'index')
  const head = await headOf(repo)
  const before = await readFile(index).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : undefined))
  const others = await stagedBeside(repo, paths)
  // Only the files that were looked at, each as itself: a file written since is not taken in unseen.
  const staged = await writeGit(repo, ['add', '-A', '--', ...paths.map((p) => `:(top,literal)${p}`)])
  if (!staged.ok) return staged.err === TRUST_FIRST ? failed(TRUST_FIRST) : { ...failed('Git could not stage the changes.'), ...detailOf(staged.err) }
  const done = await commitShown(repo, message, paths, timeout)
  // What was staged is as it was again after a commit that was not made: a stopped one may have been.
  if (!done.ok && before !== undefined && others !== null) {
    await putIndexBack(index, before, async () => !!head && (await headOf(repo))?.oid === head.oid && await stagedBeside(repo, paths) === others)
  }
  return done
}

/** What the index has for every other file, to tell whether one was staged meanwhile (by an agent, or by a hook); null when Git cannot tell. */
async function stagedBeside(repo: Repo, paths: readonly string[]): Promise<string | null> {
  const out = await gitIn(repo, ['ls-files', '--stage', '-z'])
  const shown = new Set(paths)
  return out.ok && !out.partial ? out.out.split('\0').filter((entry) => !shown.has(entry.slice(entry.indexOf('\t') + 1))).join('\0') : null
}

/** Under Git's own lock, so never in the middle of another write; left as it is when one goes on, or when `same` says that more than was put there has changed. Null: there was none yet. */
async function putIndexBack(index: string, before: Buffer | null, same: () => Promise<boolean>): Promise<void> {
  const lock = index + '.lock'
  try {
    await writeFile(lock, before ?? '', { flag: 'wx' })
  } catch {
    return
  }
  if (!await same().catch(() => false)) return rm(lock, { force: true })
  if (before) return rename(lock, index).catch(() => rm(lock, { force: true }))
  await rm(index, { force: true }).finally(() => rm(lock, { force: true }))
}

async function commitShown(repo: Repo, message: string, paths: readonly string[], timeout: number): Promise<PublishResult> {
  const index = await readStaged(repo)
  if ('failure' in index) return { ...failed('Git could not read what is staged, so nothing was committed. Try again.'), ...detailOf(index.failure) }
  if (index.files.length !== new Set(index.files).size || index.files.some((f) => !paths.includes(f)) || paths.some((p) => !index.files.includes(p))) {
    return failed('What is staged is not what was shown, so nothing was committed. Look at the changes on the computer.')
  }
  return commitIndex(repo, message, false, timeout)
}

const NO_IDENTITY = 'Git does not know your name and email yet. Set user.name and user.email in Git, then commit again.'

async function commitIndex(repo: Repo, message: string, amend: boolean, timeout = LONG_WRITE_MS): Promise<PublishResult> {
  // Keep the configured hooks and pass no paths, so unstaged edits stay outside the commit.
  const args = ['commit', ...(amend ? ['--amend'] : [])]
  const [head, signing] = await Promise.all([headOf(repo), signingOf(repo)])
  const before = head?.oid
  // Only gpg opens a window for a passphrase; ssh-keygen, with no terminal, refuses at once.
  const keyWindow = signing === 'openpgp' || signing === 'x509'
  const result = message.trim()
    ? await followedWrite(repo, [...args, '--file=-', '--cleanup=verbatim'], message.trim() + '\n', timeout, undefined, keyWindow)
    : await followedWrite(repo, [...args, '--no-edit'], undefined, timeout, undefined, keyWindow)
  if (result.ok) return { ok: true }
  if (result.err === TRUST_FIRST) return failed(TRUST_FIRST)
  // No index lock is left: git lets it go before the hooks of a commit of what is staged.
  if (result.stopped) return afterStoppedCommit(repo, before)
  // A hook may write its reason to either stream, and a long one is read from its end.
  const detail = gitFailureLines(`${result.out}\n${result.err}`, 30)
  // Asked of Git itself: what it said of the commit is in the person's language.
  if (detail && !(await gitIn(repo, ['var', 'GIT_AUTHOR_IDENT'], 10_000)).ok) return { ...failed(NO_IDENTITY), detail }
  const refused = detail ? signingRefusal(detail, signing) : null
  if (refused) return { ...failed(refused.error), ...(refused.said ? { said: refused.said } : {}), detail }
  return detail ? { ...failed('Git could not create the commit. A Git hook may have refused it.'), detail } : failed('Git could not create the commit.')
}

/** A commit stopped part way may have been made already: the branch's tip says whether. */
async function afterStoppedCommit(repo: Repo, before: string | undefined): Promise<PublishResult> {
  const now = await headOf(repo)
  if (!now || before === undefined) return failed('The commit was stopped. Whether it was made could not be read: look at the history before you commit again.')
  return now.oid !== before
    ? failed('The commit was stopped, but it had already been made.')
    : failed('The commit was stopped. Nothing was committed.')
}

export function confirmHistoryChange(folder: unknown, change: unknown, message: unknown): Promise<PublishResult> {
  if (!change || typeof change !== 'object' || typeof message !== 'string' || message.includes('\0') || message.length > 16000) {
    return Promise.resolve(stale())
  }
  const reviewed = change as Partial<HistoryChange>
  return inTrusted(folder, async (repo): Promise<PublishResult> => {
    const state = await snapshot(repo)
    if (!state || state.head.oid !== reviewed.head || (reviewed.kind !== 'amend' && reviewed.kind !== 'lease')) return stale()
    const checked = await historyOf(repo, state, reviewed.kind === 'amend' ? 'commit' : 'push')
    if (!checked || checked === 'default-unknown' || checked.revision !== reviewed.revision) return stale()
    // Recheck the checkout after any slow Git reads. The lease below stays pinned to the original tip.
    const now = await snapshot(repo)
    if (!now || now.occupied || now.revision !== state.revision) return stale()
    if (checked.kind === 'amend') {
      if (!now.index || now.index.fingerprint !== state.index?.fingerprint || (!message.trim() && !now.index.files.length)) return stale()
      return commitIndex(repo, message, true)
    }
    if (reviewed.kind !== 'lease' || reviewed.expected !== checked.expected) return stale()
    return pushTip(repo, now.head, reviewed.expected)
  })
}

const REWRITTEN = 'This branch was rewritten locally. Review the differences with origin before continuing.'

/** Refusing a fast-forward does not mean the old commits should be brought back. */
async function afterDivergence(repo: Repo, state: Snapshot, error: string): Promise<PushResult> {
  const { head, origin } = state
  if (!origin || origin.fetchRaw !== origin.raw) return { ...failed(error), why: 'diverged' }
  const tip = await gitIn(repo, ['show-ref', '--verify', '--hash', `refs/remotes/origin/${head.branch}`])
  if (tip.ok && await rewroteTip(repo, head, tip.out.trim())) return { ...failed(REWRITTEN), why: 'diverged' }
  return { ...failed('Origin has different commits. Merge them into this branch to continue.'), why: 'diverged', canMerge: true }
}

export function pushChangesBranch(folder: unknown, revision: unknown): Promise<PushResult> {
  return inTrusted(folder, async (repo): Promise<PushResult> => {
    const state = await snapshot(repo)
    if (!state?.origin || !state.head.oid || state.revision !== revision) return stale()
    const result = await pushTip(repo, state.head)
    return !result.ok && result.why === 'diverged' ? afterDivergence(repo, state, result.error) : result
  })
}

/** ssh as this repository has it set, asking nothing. */
async function quietSsh(repo: Repo): Promise<{ GIT_SSH_COMMAND: string } | undefined> {
  const configured = await gitIn(repo, ['config', '--get', 'core.sshCommand'])
  const ssh = sshWithoutQuestions(process.env, configured.ok ? configured.out : undefined)
  return ssh ? { GIT_SSH_COMMAND: ssh } : undefined
}

/** Whether a branch of origin holds a commit now, asked of origin. 'unknown' when it does not answer, or its tip is a commit not here. */
export async function originHas(repo: Repo, branch: string, oid: string): Promise<'there' | 'missing' | 'unknown'> {
  const env = await quietSsh(repo)
  const ref = `refs/heads/${branch}`
  const asked = await writeGit(repo, ['-c', 'protocol.ext.allow=never', 'ls-remote', '--', 'origin', ref], undefined, 20_000, env ? { env } : undefined)
  if (!asked.ok) return 'unknown'
  // The pattern also matches a branch whose name ends the same way.
  const tip = asked.out.split(/\r?\n/).find((line) => line.endsWith(`\t${ref}`))?.split('\t')[0]
  if (!tip) return 'missing'
  if (tip === oid) return 'there'
  if (!(await gitIn(repo, ['cat-file', '-e', `${tip}^{commit}`])).ok) return 'unknown'
  return (await gitIn(repo, ['merge-base', '--is-ancestor', oid, tip])).ok ? 'there' : 'missing'
}

/** Push the confirmed commit to one explicit ref, without mirror pushes or extra tags. */
export async function pushTip(repo: Repo, head: Snapshot['head'], expected?: string, timeout = LONG_WRITE_MS): Promise<PushResult> {
  const ref = `refs/heads/${head.branch}`
  const mode = expected ? `--force-with-lease=${ref}:${expected}` : '--no-force'
  // Never waits for an answer: with no time limit to end it, a question would hold it for good. A
  // password is not asked for (GIT_TERMINAL_PROMPT), and ssh asks nothing either.
  const env = await quietSsh(repo)
  const result = await followedWrite(repo, ['-c', 'protocol.ext.allow=never', '-c', 'remote.origin.mirror=false',
    'push', mode, '--no-follow-tags', '--recurse-submodules=no', '--', 'origin', `${head.oid}:${ref}`], undefined, timeout, env)
  if (result.ok) {
    const url = linkFromPush(result.err, (await originOf(repo))?.raw ?? '')
    return { ok: true, ...(url ? { url } : {}) }
  }
  if (result.stopped) return { ...await afterStoppedPush(repo, ref, head.oid), why: 'stopped' }
  if (/\[rejected\].*\((non-fast-forward|fetch first|stale info)\)/i.test(result.err)) {
    return expected ? stale() : { ...failed('Origin has different commits. Integrate them before pushing.'), why: 'diverged' }
  }
  // A local hook may give its reason on standard output.
  const detail = gitFailureLines(`${result.out}\n${result.err}`)
  return { ...failed('Git could not push the branch to origin. Check the connection, permissions, and Git hooks.'), ...(detail ? { detail } : {}) }
}

/** A push stopped part way may or may not have reached origin: origin is asked which. */
async function afterStoppedPush(repo: Repo, ref: string, oid: string): Promise<PublishResult> {
  const there = await gitIn(repo, ['-c', 'protocol.ext.allow=never', 'ls-remote', '--', 'origin', ref])
  if (!there.ok) return failed('The push was stopped. Whether origin took it could not be read: look at the branch again before you push.')
  return there.out.split(/\s/, 1)[0] === oid
    ? failed('The push was stopped, but origin had already taken it: the branch is on origin.')
    : failed('The push was stopped. Origin does not have this commit.')
}

async function fetchOrigin(repo: Repo, branch: string): Promise<PublishResult> {
  const fetched = await writeGit(repo, ['-c', 'protocol.ext.allow=never', '-c', 'remote.origin.mirror=false',
    'fetch', '--no-tags', '--no-recurse-submodules', '--', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
  if (fetched.ok) return { ok: true }
  if (/couldn't find remote ref/i.test(fetched.err)) return failed('Origin does not have this branch yet.')
  const detail = gitFailureLines(`${fetched.out}\n${fetched.err}`)
  return { ...failed('Git could not fetch from origin. Check the connection and permissions.'), ...(detail ? { detail } : {}) }
}

/** Merge the confirmed base into the local checkout, leaving any conflicts there for Changes. */
export function updateCheckout(folder: string, repository: string, branch: string, head: string, base: string, fixture?: string): Promise<UpdateBranchResult> {
  return inTrusted(folder, async (repo): Promise<UpdateBranchResult> => {
    if (branch === base || !base || !(await gitIn(repo, ['check-ref-format', `refs/heads/${base}`])).ok) return stale()
    const { previewTrusted } = await import('./folderTrust')
    if (!await previewTrusted(repo.top)) return askTrust(repo.top)
    const state = await snapshot(repo)
    if (!state?.origin?.fetchRaw || state.head.branch !== branch || state.head.oid !== head || state.occupied) return stale()
    const origin = state.origin
    if (fixture !== undefined ? !fixture || origin.raw !== fixture || origin.fetchRaw !== fixture :
      origin.github?.toLowerCase() !== repository || safeEndpoint(origin.fetchRaw!)?.github?.toLowerCase() !== repository) return stale()
    return mergeFromOrigin(repo, state.revision, base)
  })
}

/** Only on an explicit request after a refusal. Never merge a different upstream into the push branch. */
export function mergeChangesBranch(folder: unknown, revision: unknown): Promise<UpdateBranchResult> {
  return inTrusted(folder, async (repo): Promise<UpdateBranchResult> => {
    const state = await snapshot(repo)
    if (!state?.origin || !state.head.oid || state.occupied || state.revision !== revision || state.origin.raw !== state.origin.fetchRaw) return stale()
    return mergeFromOrigin(repo, state.revision, state.head.branch, true)
  })
}

async function mergeFromOrigin(repo: Repo, revision: string, base: string, sameBranch = false): Promise<UpdateBranchResult> {
  const { previewTrusted } = await import('./folderTrust')
  if (!await previewTrusted(repo.top)) return askTrust(repo.top)
  const clean = async () => {
    const status = await gitIn(repo, ['status', '--porcelain', '-z', '--untracked-files=normal', '--ignore-submodules=none'])
    return status.ok && !status.out
  }
  const dirty = () => failed('Commit or set aside your changes before updating the branch.')
  if (!await clean()) return dirty()
  const fetched = await fetchOrigin(repo, base)
  if (!fetched.ok) return fetched
  const latest = await gitIn(repo, ['rev-parse', '--verify', `refs/remotes/origin/${base}`])
  // The pull request's base SHA can predate newer commits. Pin the tip just fetched from origin.
  const tip = latest.out.trim()
  if (!latest.ok || !OID.test(tip)) return stale()
  if (!await clean()) return dirty()
  const after = await snapshot(repo)
  if (!after || after.occupied || after.revision !== revision || !await previewTrusted(repo.top)) return stale()
  if (sameBranch && await rewroteTip(repo, after.head, tip)) return failed(REWRITTEN)
  const result = await writeGit(repo, ['merge', '--no-edit', '--no-stat', '--no-autostash', '--no-overwrite-ignore', '--ff', '--commit', tip, '--'])
  if (result.ok) return { ok: true, conflicts: 0 }
  const conflicts = await gitIn(repo, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '--diff-filter=U', '-z', '--'])
  if (conflicts.ok && conflicts.out) return { ok: true, conflicts: conflicts.out.split('\0').filter(Boolean).length }
  // Not a conflict (no name for the merge commit, a hook that refused it, …): what Git said goes with it.
  return { ...failed(!sameBranch ? 'Git could not merge the base branch. Check Changes before trying again.' : 'Git could not merge the incoming commits. Check Changes before trying again.'), ...detailOf(`${result.out}\n${result.err}`) }
}

export function pullChangesBranch(folder: unknown, revision: unknown): Promise<PushResult> {
  return inTrusted(folder, async (repo): Promise<PushResult> => {
    const state = await snapshot(repo)
    if (!state?.origin || !state.head.oid || state.occupied || state.revision !== revision) return stale()
    const branch = state.head.branch
    // An address that cannot be checked (several, or an unsafe one) cannot be bound to the revision.
    if (!state.origin.fetchRaw) return failed('Origin has no single fetch address that can be checked, so Pull is not available here.')
    const fetched = await fetchOrigin(repo, branch)
    if (!fetched.ok) return fetched
    // The fetch can take a while: refuse if the branch, its commit or either address changed meanwhile.
    const after = await snapshot(repo)
    if (!after || after.occupied || after.revision !== revision) return stale()
    // Only a fast-forward: nothing is merged or rebased, a change that clashes with an uncommitted
    // one or overwrites an ignored local file is refused by Git, and no autostash is made.
    const merged = await writeGit(repo, ['merge', '--ff-only', '--no-edit', '--no-stat', '--no-autostash', '--no-overwrite-ignore',
      `refs/remotes/origin/${branch}`, '--'])
    if (merged.ok) return { ok: true }
    if (merged.err === TRUST_FIRST) return failed(TRUST_FIRST)
    const text = `${merged.out}\n${merged.err}`
    if (/not possible to fast-forward|diverging/i.test(text)) return afterDivergence(repo, state, 'Origin has different commits. Pull only brings in new commits on top of yours: integrate them another way.')
    if (/would be overwritten|local changes|untracked working tree/i.test(text)) return failed('Your uncommitted changes clash with the new commits. Nothing was changed: commit or set them aside first.')
    const detail = gitFailureLines(text)
    return { ...failed('Git could not bring in the new commits.'), ...(detail ? { detail } : {}) }
  })
}

// ---- Switching the checkout's branch ------------------------------------------------------------

/** The local branches, newest first, then those only a remote has yet, and those another worktree holds. */
export async function checkoutBranches(folder: unknown): Promise<CheckoutBranches | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  if (!repo) return null
  const [refs, head, trees] = await Promise.all([
    gitIn(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes']),
    headOf(repo),
    gitIn(repo, ['worktree', 'list', '--porcelain']),
  ])
  if (!refs.ok) return null
  const names = refs.out.split(/\r?\n/).filter(Boolean)
  const local = names.filter((ref) => ref.startsWith('refs/heads/')).map((ref) => ref.slice(11))
  // `git switch name` makes the local branch for a remote one, tracking it.
  const remote = [...new Set(names.flatMap((ref) => {
    const name = /^refs\/remotes\/[^/]+\/(.+)$/.exec(ref)?.[1]
    return name && name !== 'HEAD' && !local.includes(name) ? [name] : []
  }))]
  const current = head?.branch
  const inUse = trees.out.split(/\r?\n/)
    .flatMap((line) => (line.startsWith('branch refs/heads/') ? [line.slice(18)] : []))
    .filter((name) => name !== current)
  return { current, local, remote, inUse }
}

/** The files Git says a switch would overwrite, from the end of their list of tabbed lines. */
function inTheWay(said: string): string[] {
  return [...said.matchAll(/would be (?:overwritten|removed) by checkout:\r?\n((?:\t.*(?:\r?\n|$))+)/g)]
    .flatMap(([, listed]) => listed!.split(/\r?\n/).flatMap((line) => (line ? [line.slice(1)] : [])))
}

/**
 * Bind the review to the destination and to both halves of a partially staged edit. A commit is
 * offered only when it takes every file in the way: an ignored one would stay, and stop it again.
 */
async function blockedSwitch(repo: Repo, name: string, files?: readonly string[]): Promise<BlockedSwitch | undefined> {
  const state = await snapshot(repo)
  if (!state) return
  const { head, index, occupied } = state
  const blocked = { branch: head.branch }
  if (!head.oid || occupied || !index || / U\0/.test(index.fingerprint)) return blocked
  const all = await everythingIn(repo, repo.top, hash('switch', name, state.revision, index.fingerprint))
  // What a submodule has inside would stay, and the switch waits for a checkout with nothing left.
  if (typeof all === 'string' || all.submodules) return blocked
  const paths = new Set(pathsOf(all.files))
  if (index.files.some((file) => !paths.has(file))) return blocked
  if (files && (!files.length || files.some((file) => !paths.has(file)))) return blocked
  if (!index.files.length) return { ...blocked, everything: all }
  const diff = await gitIn(repo, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', '--'])
  if (!diff.ok || diff.partial) return blocked
  const staged = new Set(index.files)
  const partial = diff.out !== '' || [...paths].some((path) => !staged.has(path))
  return { ...blocked, everything: all, partial }
}

/**
 * Switches the checkout to a branch, or makes one from where it stands and switches to it. Git
 * decides: what it refuses is given back in its own words, and nothing is stashed or forced. While
 * an agent works in this checkout (`working`: the folders of the agents at work), it is done only
 * once that was confirmed.
 */
export async function switchBranch(folder: unknown, name: unknown, create: unknown, working: unknown, confirmed: unknown, commit?: unknown): Promise<SwitchBranchResult> {
  if (typeof name !== 'string' || !name || name.length > 1024 || name.startsWith('-') || name.includes('\0') || typeof create !== 'boolean') {
    return failed('That is not a branch name.')
  }
  const folders = Array.isArray(working) ? working.filter(folderOk) : []
  return inTrusted(folder, async (repo): Promise<SwitchBranchResult> => {
    if (confirmed !== true) {
      const theirs = await Promise.all(folders.map(repoOf))
      if (theirs.some((other) => other && sameFolder(other.gitDir, repo.gitDir))) return { ok: false, error: 'agents-at-work' }
    }
    if (commit !== undefined) {
      if (create || !commit || typeof commit !== 'object' || !('revision' in commit) || !('message' in commit)) return stale()
      const review = await blockedSwitch(repo, name)
      if (!review?.everything || review.everything.revision !== commit.revision) return stale()
      const saved = await stageAndCommit(repo, commit.message, pathsOf(review.everything.files))
      if (!saved.ok) return saved
      // A hook can leave more changes. Never carry them onto the next branch.
      const after = await headOf(repo)
      const clean = await gitIn(repo, ['status', '--porcelain', '--untracked-files=normal'])
      if (after?.branch !== review.branch || !clean.ok || clean.partial || clean.out.trim() || await writeInProgress(repo)) {
        return { ...stale(), committed: true }
      }
    }
    const everyCore = await checkoutWorkersFlags(repo.top)
    const done = await heldWhile(repo.top, () => writeGit(repo, ['switch', '--no-overwrite-ignore', ...(create ? ['--create', name] : [name])], undefined, undefined, { env: { LC_ALL: 'C' } }, everyCore))
    if (done.ok) return { ok: true }
    const failure = done.err === TRUST_FIRST ? failed(TRUST_FIRST) : { ...failed('Git could not switch the branch.'), detail: done.err.trim() }
    if (commit !== undefined) return { ...failure, committed: true }
    if (!create && /would be (?:overwritten|removed) by checkout/i.test(done.err)) return { ...failure, blocked: await blockedSwitch(repo, name, inTheWay(done.err)) }
    return failure
  })
}

export function previewChangesRepository(folder: unknown, revision: unknown): Promise<RepositoryDraftResult> {
  return inCheckout(folder, async (repo): Promise<RepositoryDraftResult> => {
    const state = await snapshot(repo)
    if (!state || state.revision !== revision || state.occupied || !await noRemotes(repo)) return stale()
    if (!state.head.oid) return failed('Create a commit before publishing this repository.')
    const owner = await repositoryOwner(repo.top)
    if (!owner.ok) return owner
    const root = await repositoryRoot(repo.top) ?? repo.top
    const name = basename(root).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 100).replace(/(?:\.git)+$/i, '')
    return { ok: true, draft: { login: owner.login, name: /[a-zA-Z0-9_]/.test(name) ? name : 'repository', private: true } }
  })
}

export function publishChangesRepository(folder: unknown, revision: unknown, draft: unknown): Promise<PublishResult> {
  const input = draft as Partial<RepositoryDraft> | null
  if (!input || typeof input.login !== 'string' || typeof input.private !== 'boolean') return Promise.resolve(stale())
  if (typeof input.name !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(input.name) || /^\.+$|\.git$/i.test(input.name)) {
    return Promise.resolve(failed('Choose a repository name with letters, numbers, dots, hyphens or underscores.'))
  }
  const reviewed = { login: input.login, name: input.name, private: input.private }
  return inTrusted(folder, async (repo): Promise<PublishResult> => {
    const reviewedState = async () => {
      const state = await snapshot(repo)
      return state?.head.oid && !state.occupied && state.revision === revision && await noRemotes(repo) ? state : null
    }
    const before = await reviewedState()
    if (!before) return stale()
    const created = await createGitHubRepository(repo.top, reviewed, async () => !!await reviewedState())
    if (!created.ok) return created
    // Never replace an existing remote, delete a created repository, or retry creation to retry a push.
    const stopped: PublishResult = { ...failed('The repository was created on GitHub. Check the branch and origin before pushing.'),
      detail: created.url, repositoryCreated: true }
    // HEAD may have moved during the request. Connect the new remote anyway so the user
    // can review the new tip in Push. Never take over a remote added in the meantime.
    if (!await noRemotes(repo)) return stopped
    const added = await writeGit(repo, ['remote', 'add', 'origin', created.remote])
    if (!added.ok) return stopped
    const now = await snapshot(repo)
    // InsteadOf may switch between HTTPS and SSH. Check the complete destination of both
    // operations, accepting only the same repository on github.com.
    const fullName = `${reviewed.login}/${reviewed.name}`.toLowerCase()
    const matches = (address: string | null) => {
      if (address === created.remote) return true
      const path = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)(.+)$/i.exec(address ?? '')?.[1]
      return path?.replace(/\.git$/i, '').toLowerCase() === fullName
    }
    if (!now?.origin || !matches(now.origin.raw) || !matches(now.origin.fetchRaw)) return stopped
    if (now.occupied || now.head.branch !== before.head.branch || now.head.oid !== before.head.oid) {
      return { ...failed('The repository was created and origin was set. The branch changed. Review it in Push before sending anything.'),
        detail: created.url, repositoryCreated: true }
    }
    // Its dialog shows neither how long a push runs nor a way to stop it: two minutes, as other
    // writes. A push cut off there is done again from Push, which waits longer.
    const pushed = await pushTip(repo, now.head, undefined, SHORT_WRITE_MS)
    if (!pushed.ok) return { ...failed('The repository was created and origin was set. Close this dialog and use Push to try again.'),
      detail: pushed.detail ?? pushed.error, repositoryCreated: true }
    return { ok: true, url: created.url }
  })
}

/** What a pull request of the checkout is made from: the repository of its origin, its branch and commit. */
export interface PullRequestFrom { repository: string; branch: string; head: string }

/** The same for the app to make one elsewhere: null when the checkout is not as it was shown. */
export async function pullRequestFrom(folder: unknown, revision: unknown): Promise<PullRequestFrom | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  return repo && fromOf(repo, revision)
}

async function fromOf(repo: Repo, revision: unknown): Promise<PullRequestFrom | null> {
  const state = await snapshot(repo)
  if (!state?.origin?.github || !state.head.oid || state.revision !== revision) return null
  return { repository: state.origin.github, branch: state.head.branch, head: state.head.oid }
}

export function previewChangesPullRequest(folder: unknown, revision: unknown): Promise<PullRequestDraftResult> {
  return inCheckout(folder, async (repo): Promise<PullRequestDraftResult> => {
    const from = await fromOf(repo, revision)
    if (!from) return stale()
    const prepared = await prepareGitHubPullRequest(repo.top, from.repository, from.branch, from.head)
    const template = prepared.ok ? await pullRequestTemplate(repo, `origin/${prepared.draft.base}`) : undefined
    return prepared.ok && template && pullRequestBodyOk(template) ? { ok: true, draft: { ...prepared.draft, body: template } } : prepared
  })
}

const pullRequestBodyOk = (body: unknown) => typeof body === 'string' && body.length <= 65000 && !body.includes('\0')

/** What the person wrote and was shown for a pull request, when it can be one. */
export function pullRequestDraftOf(draft: unknown): PullRequestDraft | null {
  const input = (draft && typeof draft === 'object' ? draft : {}) as Partial<PullRequestDraft>
  return typeof input.login !== 'string' || !/^[\w-]{1,100}$/.test(input.login) ||
    typeof input.base !== 'string' || !input.base || input.base.length > 1000 || typeof input.repository !== 'string' ||
    typeof input.branch !== 'string' || typeof input.head !== 'string' ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.length > 256 || /[\r\n\0]/.test(input.title) ||
    !pullRequestBodyOk(input.body) || (input.draft !== undefined && typeof input.draft !== 'boolean') ? null : input as PullRequestDraft
}

export const BAD_DRAFT = failed('Check the pull request title and description.')

export function publishChangesPullRequest(folder: unknown, revision: unknown, draft: unknown): Promise<PullRequestMade> {
  const input = pullRequestDraftOf(draft)
  if (!input) return Promise.resolve(BAD_DRAFT)
  return inCheckout(folder, async (repo): Promise<PullRequestMade> => {
    const from = await fromOf(repo, revision)
    return from ? createGitHubPullRequest(repo.top, from.repository, from.branch, from.head, input) : stale()
  })
}
