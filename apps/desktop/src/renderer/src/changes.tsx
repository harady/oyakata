// What a session's folder has changed: a "+N −M" chip in its pane's header, and the files in two
// groups (not committed yet, committed on the branch) whose diffs open in place (ChangesView),
// shown in the right sidebar (rightSidebar.tsx). A line of a diff takes a note for an agent
// (diffNotes.tsx); the notes are sent together from the bar above the changes.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { changeLineBreakdown, changeTotals, isHere, parsePlace, REVIEW_INSTRUCTIONS_MAX, type BranchChanges, type BranchFile, type ChangeGroup, type DiffLine, type DiffNote, type FileLinkPosition, type RecordedPatch, type UncommittedScope } from '@oyakata/core'
import { DiffView } from './chatDiff'
import { watchFolder } from './files'
import { trusting } from './folderTrustAsk'
import { lineOfNote, moveNote, newNoteKey, NoteCard, NoteEditor, NotesBar, unfinishedNoteLines, type ChangesNotes } from './diffNotes'
import { useMissingGitHint } from './gitHead'
import { dateLocale, sentences, t } from './i18n'
import { RequestedChangeContext } from './requestedChange'
import { FollowContext, followed, forgetOpened, noteClosed, noteOpened } from './changesFollow'
import type { OpenChangeRequest } from '@oyakata/core'
import { someNames } from './someNames'
import { shortPath } from './chatFormat'
import { FilesBeforeNote } from './filesBeforeNote'
import { changesOwner, FILES_KEPT_DAYS, type FilesBefore, type Unkept } from '../../shared/filesBefore'
import { turnDiffFiles, type TurnDiffOperation } from './turnDiffFiles'
import { changesRestMs, readBesideList, readingChanges } from './changesPace'
import { ChangesPublish } from './changesPublish'
import { SubmoduleFiles } from './changesSubmodule'
import type { BranchTree } from './branchRecovery'
import { BranchSwitch } from './branchSwitch'
import { HtmlComparison } from './htmlComparison'
import { ChangesFindContext, ChangesFindScope } from './changesFind'
import { withoutTrimChanges } from './diffWhitespace'
import { createListeners } from './listeners'
import { keepRecent } from './keptRecent'
import { keptWords } from './keptWords'
import { loadJson, saveJson } from './storage'
import { stillViewed, viewedKey, viewedLinesHash, viewedSignature } from './changesViewed'
import { viewedStore } from './viewedMarks'
import type { AtOnceResult, ChangeConflict, ChangePatch, ChangesComparison, CodexReviewResult, CodexTurnDiff, ComparisonCommit, ConflictPlaces, GitOperation, ImageChange } from '../../shared/api'

// ---- The changes of each folder, shared by its chip and its frame --------------------------

/** What a folder that has not been read yet stands for: told apart from "no changes" by being this very object. */
const NONE: BranchChanges = { uncommitted: [], committed: [], base: null }
/** A look shorter than this shows nothing, so that a fast one does not flicker. */
const LOADING_DELAY_MS = 300

// ---- The files marked "viewed": folded, and unmarked once they change ------------------------

const { use: useViewedMarks, set: setViewed } = viewedStore('oyakata.changes.viewed')
const found = new Map<string, BranchChanges>()
/**
 * What was last read of the folders looked at lately, for showing while Git reads them again. It
 * may be old: nothing is staged or discarded from it (see `old`).
 */
const kept = new Map<string, BranchChanges>()
const KEPT_READS = 12
/** A list longer than this is not held on to. */
const KEPT_FILES = 3000
const old = new WeakSet<BranchChanges>()
const shownOf = (key: string): BranchChanges => found.get(key) ?? kept.get(key) ?? NONE
/** The rows whose diffs are open, to open them again when the list is come back to. */
const openRows = new Map<string, string>()
const OPEN_ROWS = 200
/** Those that were open in the folder as the list was come back to; each is opened once. */
const ReopenContext = createContext<ReadonlySet<string>>(new Set())
/** The diffs open, by side and path: each reads its file again and says whether it is still as shown. */
const ShownDiffsContext = createContext<Map<string, () => Promise<boolean>>>(new Map())
const readers = new Map<string, Set<() => void>>()
const looking = new Set<string>()
/** Asked again while a look was under way: looked at once more when it ends, so nothing is missed. */
const askedAgain = new Set<string>()
const lookedAt = new Map<string, number>()
/** Folders read once more for having moved under a read; not again until a read finds them still. */
const readAgain = new Set<string>()
/** What was told and what was looked at, in the order it happened: a look begun after a telling has seen what was told. */
let happened = 0
const lookedAfter = new Map<string, number>()
const toldOf = new Map<string, number>()
/** Whether what a folder's files were last told to have done has been looked at, or is being. */
const seen = (folder: string): boolean => (lookedAfter.get(`${folder}\0all`) ?? 0) > (toldOf.get(folder) ?? 0)
/** A branch switched to is told as the folder's change just before it is said to be done. */
const SWITCHED_MS = 300
/** The window coming back looks again at most this often (it can come back many times a minute). */
const BACK_GAP_MS = 5000
const COMMIT_OPTION = 'commit:'
const SINCE_OPTION = 'since:'
const LAST_TURN_OPTION = ':last-turn'

/**
 * Looks again at a folder's changes, one look at a time per folder. `unlessWithin` skips it when
 * the folder was looked at that recently.
 */
export function refreshChanges(folder: string, unlessWithin = 0, scope: UncommittedScope = 'all'): void {
  const key = `${folder}\0${scope}`
  const listeners = readers.get(key)
  if (!listeners) return
  if (unlessWithin && Date.now() - (lookedAt.get(key) ?? 0) < unlessWithin) return
  if (looking.has(key)) {
    askedAgain.add(key)
    return
  }
  looking.add(key)
  lookedAt.set(key, Date.now())
  lookedAfter.set(key, ++happened)
  const done = () => {
    looking.delete(key)
    if (askedAgain.delete(key)) refreshChanges(folder, 0, scope)
  }
  const keep = (changes: BranchChanges) => {
    // The last reader may have left and a different view opened while Git was running.
    if (readers.get(key) !== listeners) return
    kept.delete(key)
    found.set(key, changes)
    for (const notify of listeners) notify()
  }
  void readingChanges(folder, window.oyakata.branchChanges(folder, scope), scope === 'all').then((changes) => {
    keep(changes)
    if (scope === 'all') {
      // At once, without the rest; only once, so that commits one after another do not keep Git at it.
      if (!changes.moved) readAgain.delete(folder)
      else if (!readAgain.has(folder)) {
        readAgain.add(folder)
        lookAtChanges(folder)
      }
    }
    done()
  }, () => {
    // A first look that failed is over too: it must not read as still loading, nor stay old for good.
    const had = found.get(key)
    if (!had || old.has(had)) keep({ ...NONE, unread: true })
    done()
  })
}

/**
 * Looks at the whole of a folder's changes and, beside it, at what is staged and what is not: one after
 * the other, the person waits twice before a diff is read anew.
 */
function lookAtChanges(folder: string, unlessWithin = 0): void {
  for (const scope of ['all', 'staged', 'unstaged'] as const) refreshChanges(folder, unlessWithin, scope)
  if (readers.has(`${folder}\0staged`)) readBesideList(folder)
}

function useChanges(folder: string, scope: UncommittedScope = 'all'): BranchChanges {
  const key = `${folder}\0${scope}`
  const subscribe = useCallback((notify: () => void) => {
    const listeners = readers.get(key) ?? new Set<() => void>()
    readers.set(key, listeners)
    listeners.add(notify)
    const before = kept.get(key)
    if (before && !found.has(key)) found.set(key, before)
    return () => {
      listeners.delete(notify)
      if (listeners.size) return
      readers.delete(key)
      const last = found.get(key)
      if (last && !last.unread && !last.untrusted && !last.apart && last.uncommitted.length + last.committed.length <= KEPT_FILES) {
        old.add(last)
        keepRecent(kept, key, last, KEPT_READS)
      }
      found.delete(key)
      lookedAt.delete(key)
      lookedAfter.delete(key)
      askedAgain.delete(key)
    }
  }, [key])
  return useSyncExternalStore(subscribe, () => shownOf(key))
}

/** Looks again at every folder shown: what was read before a folder was trusted is not kept. */
export function refreshAllChanges(which: (folder: string) => boolean = () => true): void {
  for (const key of readers.keys()) {
    const [folder, scope] = key.split('\0') as [string, UncommittedScope]
    if (which(folder)) refreshChanges(folder, 0, scope)
  }
}

/** Looks at a folder once another branch is in it, unless what it was told began that already. */
function refreshSwitched(folder: string): void {
  refreshChanges(folder, seen(folder) ? SWITCHED_MS : 0)
}

/** Whether what is staged or not was asked for no earlier than the whole was. */
const readWith = (folder: string, scope: UncommittedScope): boolean =>
  (lookedAfter.get(`${folder}\0${scope}`) ?? 0) > (lookedAfter.get(`${folder}\0all`) ?? 0)

/** Looks again at those on another machine, once it is connected or cut off. */
export const refreshChangesElsewhere = (): void => refreshAllChanges((folder) => !isHere(folder))

/** Looks again as the folder's files change, when the window comes back, and when `trigger` changes (an agent's turn started or ended). */
function useLookAgain(folder: string, trigger: unknown, onReturn?: () => void): void {
  useEffect(() => {
    lookAtChanges(folder)
  }, [folder, trigger])
  useEffect(() => {
    let lastReturn = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    // Out of sight, nothing is looked at: what changed meanwhile is, as the window comes back.
    let missed = false
    // The writing has stopped: what it left is read without the rest, when that is allowed.
    let settled = false
    const follow = () => {
      timer = undefined
      if (seen(folder)) return
      if (document.hidden) {
        missed = true
        return
      }
      const rest = changesRestMs(folder, settled)
      if (rest) timer = setTimeout(follow, rest)
      else lookAtChanges(folder)
    }
    const stop = watchFolder(folder, () => {
      toldOf.set(folder, ++happened)
      settled = false
      if (!timer) follow()
    })
    const stopSettled = window.oyakata.onFolderSettled((f) => {
      // Waiting out a rest, or a reading: looked at again now.
      if (f !== folder || !timer) return
      settled = true
      clearTimeout(timer)
      follow()
    })
    const onBack = () => {
      if (document.hidden) return
      lookAtChanges(folder, missed ? 0 : BACK_GAP_MS)
      missed = false
      if (onReturn && Date.now() - lastReturn >= BACK_GAP_MS) {
        lastReturn = Date.now()
        onReturn()
      }
    }
    window.addEventListener('focus', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => {
      stop()
      stopSettled()
      clearTimeout(timer)
      window.removeEventListener('focus', onBack)
      document.removeEventListener('visibilitychange', onBack)
    }
  }, [folder, onReturn])
}

// ---- The pieces --------------------------------------------------------------------------------

const OUTSIDE = 'This folder is not in a Git repository, so it has no changes to show.'

/** Why a folder's changes are not shown, or not all of them. */
function WhyUnread({ changes, folder }: { changes: BranchChanges; folder: string }) {
  const gitHint = useMissingGitHint(!!changes.unread && isHere(folder))
  if (changes.untrusted) return <p className="changes-note" role="status">{t('Some changes are not shown until this folder is trusted. Start a chat in it and trust it.')}</p>
  if (changes.apart) return <p className="changes-note" role="status">{t('Not connected to {machine}. Open or restart a session there to connect.', { machine: parsePlace(folder)?.machine?.name ?? '' })}</p>
  return changes.unread ? <p className="changes-note" role="alert">{gitHint ?? t('The changes could not be read from the computer.')}</p> : null
}

/** Says a folder is still being read, once that has taken a moment. */
function ReadingChanges() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LOADING_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  return slow ? <p className="changes-none" role="status">{t('Loading…')}</p> : null
}

/** All the folder's uncommitted and committed changes in one line: how many files, and the lines added and removed. */
function ChangesTotal(props: { folder: string; room?: boolean }) {
  const changes = useChanges(props.folder)
  const totals = changeTotals(changes)
  const breakdown = useMemo(() => changeLineBreakdown(changes), [changes])
  // Its line is held while the total is still to be read, so the rows do not go down when it comes.
  if (!totals.files) return props.room ? <p className="changes-total" style={{ visibility: 'hidden' }} aria-hidden="true">&nbsp;</p> : null
  const labels = { source: t('Source and other files'), tests: t('Tests'), generated: t('Generated files') }
  const details = (Object.keys(breakdown) as (keyof typeof breakdown)[])
    .filter((kind) => breakdown[kind].added || breakdown[kind].removed)
    .map((kind) => t('{category}: +{added} −{removed}', { category: labels[kind], ...breakdown[kind] }))
    .join('\n')
  return (
    <p className="changes-total" aria-label={t('{files} files changed: {added} lines added, {removed} removed', totals)} title={details || undefined}>
      <span>{t(totals.files === 1 ? '{files} file' : '{files} files', { files: totals.files })}</span>{' '}
      <span className="add">+{totals.added}</span> <span className="del">−{totals.removed}</span>
    </p>
  )
}

/** A folder's changes in two groups, each file opening its diff in place. */
export function ChangesView(props: { folder: string; busy: boolean; notes?: ChangesNotes; reviewSessionId?: string; draftSessionId?: string; onAskToResolve?: (paths: string[]) => string | null; onAskAgent?: (message: string) => string | null; branchTree: BranchTree; workingFolders: () => readonly string[]; onOpenFile: (path: string, keep: boolean, position?: FileLinkPosition) => void; onPreviewHtml: (path: string) => void }) {
  const sending = useRef(false)
  const [selectedChange, setSelectedChange] = useState<OpenChangeRequest>()
  const [indexPending, setIndexPending] = useState(false)
  const [gitState, setGitState] = useState<{ folder: string; operation: GitOperation | null }>()
  const [operationError, setOperationError] = useState<{ folder: string; message: string }>()
  const [indexError, setIndexError] = useState<{ folder: string; scope: UncommittedScope; message: string }>()
  const [choice, setChoice] = useState<{ folder: string; comparison: ChangesComparison }>()
  const [turnScope, setTurnScope] = useState<string>()
  const [localBranches, setLocalBranches] = useState<{ folder: string; branches: string[] }>()
  const [recentCommits, setRecentCommits] = useState<{ folder: string; commits: ComparisonCommit[] }>()
  const [optionsRequest, setOptionsRequest] = useState(0)
  const requestOptions = useCallback(() => setOptionsRequest((request) => request + 1), [])
  const [compared, setCompared] = useState<{ folder: string; comparison: ChangesComparison; changes: BranchChanges }>()
  const { folder, reviewSessionId } = props
  // Only as the list comes into view: moving between folders or comparisons within it opens nothing.
  const [reopen] = useState(() => new Set([...openRows].filter(([, of]) => of === folder).map(([row]) => row)))
  // On another machine, files are not opened, and drafts by an agent and what is done on GitHub are left out.
  const here = isHere(folder)
  const requestedChange = useContext(RequestedChangeContext)?.request
  // The repository the folder is a worktree of: the file last opened in another of its worktrees opens here too.
  const [repository, setRepository] = useState<{ folder: string; root?: string }>()
  useEffect(() => {
    let live = true
    window.oyakata.listWorktrees(folder).then((list) => { if (live) setRepository({ folder, root: list?.root }) }, () => { if (live) setRepository({ folder }) })
    return () => { live = false }
  }, [folder])
  const root = repository?.folder === folder ? repository.root : undefined
  const lastTurn = !!reviewSessionId && turnScope === reviewSessionId
  const comparison = choice?.folder === folder ? choice.comparison : undefined
  const commit = typeof comparison === 'object' ? comparison.commit : undefined
  const sinceCommit = typeof comparison === 'object' && comparison.since
  const comparisonValue = commit ? (sinceCommit ? SINCE_OPTION : COMMIT_OPTION) + commit : typeof comparison === 'string' ? comparison : ''
  const branches = localBranches?.folder === folder ? localBranches.branches : []
  const commits = recentCommits?.folder === folder ? recentCommits.commits : []
  const all = useChanges(props.folder)
  const branchRefresh = all !== NONE && !all.unread && (all.base || all.uncommitted.length || branches.length || commits.length) ? all : undefined
  const comparisonRefresh = typeof comparison === 'string' || sinceCommit ? all : undefined
  const stagedRead = useChanges(props.folder, 'staged')
  const unstagedRead = useChanges(props.folder, 'unstaged')
  const operation = gitState?.folder === folder ? gitState.operation : null
  // Shown as it was last read: what changes the files or the index waits for it to be read again.
  const stale = [all, stagedRead, unstagedRead].some((read) => old.has(read))
  // A list shown as it was last read opens nothing yet: its row may be gone, or on the other side by now.
  const follow = useMemo(() => {
    const path = root ? followed(root, folder) : undefined
    let taken = false
    return { root, folder, take: (file: string) => !stale && !taken && file === path && (taken = true) }
  }, [root, folder, stale])
  const shownDiffs = useRef(new Map<string, () => Promise<boolean>>())
  /** Whether each diff open on these files still reads as it is shown; where not, the new one is shown and that is said. */
  const asShown = async (side: IndexSide, files: readonly BranchFile[]): Promise<boolean> => {
    const checks = files.flatMap((file) => shownDiffs.current.get(`${side}\0${file.path}`) ?? [])
    const same = (await Promise.all(checks.map((check) => check()))).every(Boolean)
    if (!same) {
      setIndexError({ folder, scope: side, message: t('The diff changed. Review it and try again.') })
      refreshChanges(folder)
    }
    return same
  }
  useEffect(() => {
    let active = true
    void window.oyakata.gitOperation(folder).then(
      (operation) => { if (active) setGitState({ folder, operation }) },
      () => { if (active) setGitState({ folder, operation: null }) },
    )
    return () => { active = false }
  }, [folder, all])
  useLookAgain(folder, props.busy, requestOptions)
  useEffect(() => {
    if (!requestedChange) return
    setSelectedChange(requestedChange)
    setTurnScope(undefined)
    setIndexError(undefined)
    refreshChanges(folder)
  }, [folder, requestedChange])
  // What is staged and what is not are read again whenever the whole of it is, unless they were with it.
  useEffect(() => {
    for (const scope of ['staged', 'unstaged'] as const) if (!readWith(props.folder, scope)) refreshChanges(props.folder, 0, scope)
  }, [props.folder, all])
  useEffect(() => {
    let live = true
    // References and history can load independently of each other and of the file diffs.
    void window.oyakata.comparisonBranches(folder).then((branches) => {
      if (!live) return
      setLocalBranches({ folder, branches })
      setChoice((current) => current?.folder === folder && typeof current.comparison === 'string' &&
        !branches.includes(current.comparison) ? undefined : current)
    }, () => {})
    void window.oyakata.comparisonCommits(folder).then((commits) => {
      if (!live) return
      setRecentCommits({ folder, commits })
      setChoice((current) => {
        if (current?.folder !== folder || typeof current.comparison === 'string') return current
        const { commit } = current.comparison
        return commits.some(({ id }) => id === commit) ? current : undefined
      })
    }, () => {})
    return () => { live = false }
  }, [folder, props.busy, optionsRequest, all.apart])
  useEffect(() => {
    if (!comparison) return
    let live = true
    const settle = (result: BranchChanges) => { if (live) setCompared({ folder, comparison, changes: result }) }
    void window.oyakata.branchChanges(folder, undefined, comparison).then(settle, () => settle(NONE))
    return () => { live = false }
  }, [folder, comparison, comparisonRefresh])
  /** True once it is done: what is shown of the file is over then. */
  const updateIndex = async (scope: IndexSide, file: BranchFile, hunk?: SelectedHunk): Promise<boolean> => {
    if (indexPending || stale) return false
    setIndexPending(true)
    setIndexError(undefined)
    try {
      if (!hunk && !(await asShown(scope, [file]))) return false
      const stage = (withMarks: boolean) => window.oyakata.stageChangeFile(folder, scope === 'unstaged', file.path, file.oldPath, withMarks)
      const change = hunk ? window.oyakata.stageDiffHunk(folder, scope, file.path, hunk.revision, hunk.index) : stage(false)
      let result = await change.catch(() => 'failed' as const)
      if (result === 'marks' && confirm([t('This file still has conflict markers (<<<<<<< and >>>>>>>). Stage it anyway?'), JSON.stringify(file.path)].join('\n\n'))) {
        result = await stage(true).catch(() => 'failed' as const)
      }
      if (result !== 'ok' && result !== 'marks') {
        const message = result === 'filtered' ? t('Use the terminal to stage this file because it has a Git filter.')
          : result === 'stale' ? t('The diff changed. Review it and try again.')
          : result === 'too-large' ? t('Hunk actions are unavailable when the index version exceeds 1 MiB.')
          : t('Could not change the staging for {file}.', { file: file.path })
        setIndexError({ folder, scope, message })
      }
      refreshChanges(folder)
      return result === 'ok'
    } finally {
      setIndexPending(false)
    }
  }
  /** Whether a discard of edited files can be undone: nothing of another machine's files is copied here. */
  const keptWords = () => (here ? t('What the files hold now is kept on this computer for {n} days, so you can undo this.', { n: FILES_KEPT_DAYS }) : t('This cannot be undone.'))
  /** Discards; when what files hold could not be kept first, only after another yes. Null after a no. */
  const keptFirst = async <T,>(run: (unkeptToo?: boolean) => Promise<T | Unkept>): Promise<T | null> => {
    const unkept = (result: T | Unkept): result is Unkept => typeof result === 'object' && !!result && 'unkept' in result
    const first = await run()
    if (!unkept(first)) return first
    if (!confirm([t('What these files hold now could not be kept, so it cannot be brought back:'), someNames(first.unkept.map((path) => shortPath(path, folder)), 10, '\n'), t('Discard the changes anyway?')].join('\n\n'))) return null
    const second = await run(true)
    return unkept(second) ? null : second
  }
  const discard = async (file: BranchFile, hunk?: SelectedHunk): Promise<boolean> => {
    if (indexPending || stale) return false
    const scope = 'unstaged'
    const question = file.untracked
      ? here ? 'Move this untracked file to the trash?' : 'Permanently delete this untracked file?'
      : hunk ? 'Discard only this hunk (from line {line})? The other changes will be kept.'
      : 'Discard the unstaged changes in this file? Staged changes will be kept.'
    setIndexPending(true)
    setIndexError(undefined)
    try {
      // The file as it is while the question is open: saved meanwhile, it is not what was asked about.
      const [stamp] = hunk ? [] : await window.oyakata.changeStamps(folder, [file.path]).catch(() => [])
      // After the stamp: what is written from here on is refused by it.
      if (!hunk && !(await asShown(scope, [file]))) return false
      if (!confirm([t(question, { line: hunk?.line ?? 1 }), JSON.stringify(file.path), ...(file.untracked && here ? [] : [...(hunk || file.untracked ? [] : [t('Changes made before the agent began go too.')]), keptWords()])].join('\n\n'))) return false
      const result = await keptFirst((unkeptToo) => (hunk ? window.oyakata.discardDiffHunk(folder, file.path, hunk.revision, hunk.index, unkeptToo)
        : window.oyakata.discardChangeFile(folder, file.path, file.untracked === true, stamp ?? '', unkeptToo)).catch(() => 'failed' as const))
      if (result === null) return false
      if (result !== 'ok') {
        const message = result === 'filtered' ? t('Use the terminal to discard this file because it has a Git filter.')
          : result === 'stale' ? t('The diff changed. Review it and try again.')
          : result === 'too-large' ? t('Hunk actions are unavailable when the index version exceeds 1 MiB.')
          : t('Could not discard changes in {file}.', { file: file.path })
        setIndexError({ folder, scope, message })
      }
      refreshChanges(folder)
      return result === 'ok'
    } finally {
      setIndexPending(false)
    }
  }
  /** What came of doing it to all: nothing is said when it was done to each. */
  const settleAll = (scope: IndexSide, result: AtOnceResult | 'failed', stage: boolean) => {
    const left = result === 'failed' ? [] : [...result.failed, ...result.filtered]
    if (result === 'failed' || left.length) setIndexError({ folder, scope, message: result === 'failed'
      ? t(stage ? 'Could not change the staging. Try again.' : 'Could not discard the changes. Try again.')
      : sentences(t(stage ? 'Files done: {done}. Left as they were: {files}.' : 'Files discarded: {done}. Left as they were: {files}.', { done: result.done, files: someNames(left, 5, ', ') }),
        result.filtered.length > 0 && t('Use the terminal for files that have a Git filter.')) })
    refreshChanges(folder)
  }
  const updateAll = async (scope: IndexSide, files: readonly BranchFile[]) => {
    if (indexPending || stale) return
    setIndexPending(true)
    setIndexError(undefined)
    try {
      if (!(await asShown(scope, files))) return
      settleAll(scope, await window.oyakata.stageChangeFiles(folder, scope === 'unstaged', files.map(({ path, oldPath }) => ({ path, ...(oldPath ? { oldPath } : {}) }))).catch(() => 'failed' as const), true)
    } finally {
      setIndexPending(false)
    }
  }
  const discardAll = async (files: readonly BranchFile[]) => {
    if (indexPending || stale) return
    const fresh = files.filter((file) => file.untracked)
    const edited = files.length - fresh.length
    setIndexPending(true)
    setIndexError(undefined)
    try {
      // The files as they are while the question is open: one saved meanwhile is not what was asked about, and is left.
      const stamps = await window.oyakata.changeStamps(folder, files.map((file) => file.path)).catch((): string[] => [])
      if (!(await asShown('unstaged', files))) return
      if (!confirm([
        t('Discard all unstaged changes?'),
        ...(edited ? [t(edited === 1 ? 'The changes in 1 file will be discarded. Staged changes will be kept.' : 'The changes in {n} files will be discarded. Staged changes will be kept.', { n: edited })] : []),
        ...(fresh.length ? [[t(here
          ? fresh.length === 1 ? '1 new file, not in Git yet, will be moved to the trash:' : '{n} new files, not in Git yet, will be moved to the trash:'
          : fresh.length === 1 ? '1 new file, not in Git yet, will be deleted permanently:' : '{n} new files, not in Git yet, will be deleted permanently:', { n: fresh.length }),
        someNames(fresh.map((file) => file.path), 10, '\n')].join('\n')] : []),
        ...(edited ? [t('Changes made before the agent began go too.'), keptWords()] : here ? [] : [t('This cannot be undone.')]),
      ].join('\n\n'))) return
      const asked = files.map(({ path, untracked }, i) => ({ path, stamp: stamps[i] ?? '', ...(untracked ? { untracked } : {}) }))
      const result = await keptFirst((unkeptToo) => window.oyakata.discardChangeFiles(folder, asked, unkeptToo).catch(() => 'failed' as const))
      if (result !== null) settleAll('unstaged', result, false)
    } finally {
      setIndexPending(false)
    }
  }
  const abort = async (current: GitOperation) => {
    if (indexPending) return
    const question = current.kind === 'merge' ? 'Abort the merge?' : 'Abort the rebase?'
    if (!confirm([t(question), folder, t('Changes made to resolve conflicts may be lost.')].join('\n\n'))) return
    setIndexPending(true)
    setOperationError(undefined)
    try {
      const result = await window.oyakata.abortGitOperation(folder, current.kind, current.token).catch(() => 'failed' as const)
      if (result !== 'ok') {
        const message = result === 'filtered' ? t('Use the terminal to abort because this repository has Git filters.')
          : result === 'stale' ? t('The Git operation has changed. Review it and try again.')
          : t('Git could not abort this operation.')
        setOperationError({ folder, message })
      } else {
        setGitState({ folder, operation: null })
      }
      refreshChanges(folder)
    } finally {
      setIndexPending(false)
    }
  }
  const carryOn = async (current: GitOperation) => {
    if (indexPending) return
    setIndexPending(true)
    setOperationError(undefined)
    try {
      const go = (withMarks: boolean) => trusting(() => window.oyakata.continueGitOperation(folder, current.kind, current.token, withMarks), setIndexPending).catch(() => 'failed' as const)
      let result = await go(false)
      if (typeof result === 'object' && 'marks' in result && confirm([t('These files still have conflict markers (<<<<<<< and >>>>>>>), which would be committed. Continue anyway?'),
        result.marks.slice(0, 10).map((path) => JSON.stringify(path)).join('\n') + (result.marks.length > 10 ? '\n…' : '')].join('\n\n'))) result = await go(true)
      if (!result) return
      if (result !== 'ok' && !(typeof result === 'object' && 'marks' in result)) {
        const message = typeof result === 'object' ? t('The folder is not trusted yet')
          : result === 'filtered' ? t('Use the terminal to continue because this repository has Git filters.')
          : result === 'stale' ? t('The Git operation has changed. Review it and try again.')
          : t('Git could not continue this operation.')
        setOperationError({ folder, message })
      }
      // A rebase may have stopped again, at the next commit.
      setGitState({ folder, operation: await window.oyakata.gitOperation(folder).catch(() => null) })
      refreshChanges(folder)
    } finally {
      setIndexPending(false)
    }
  }
  const committed = !comparison ? all : compared?.folder === folder && compared.comparison === comparison ? compared.changes : undefined
  const selected = requestedChange ?? selectedChange
  // The file shown from the CLI goes with its change: staged, committed or put back, it is not kept.
  const [gone, setGone] = useState<OpenChangeRequest>()
  const asked = selected?.folder === folder && selected !== gone ? selected : undefined
  const askedList = asked?.scope === 'staged' ? stagedRead : unstagedRead
  useEffect(() => {
    // A list cut short, or not read, says nothing of a file it does not name.
    if (!asked || askedList === NONE || askedList.unread || askedList.more || askedList.uncommitted.some((file) => file.path === asked.file.path)) return
    let live = true
    // Git itself is asked too: the list may be from before the file was shown, and it names a renamed file by its new name only.
    void window.oyakata.changeDiff(folder, 'uncommitted', asked.file.path, undefined, asked.scope).then((patch) => { if (live && !patch) setGone(asked) }, () => {})
    return () => { live = false }
  }, [folder, asked, askedList])
  // As Git has them, whatever is going on; a computer with an earlier version tells them only of a merge or rebase.
  const conflicts = stagedRead.conflicts ?? operation?.conflicts
  // A file in conflict has no staged side: it is listed as unstaged, where it is resolved and staged.
  const stagedFiles = useMemo(() => conflicts?.length ? stagedRead.uncommitted.filter((file) => !conflicts.includes(file.path)) : stagedRead.uncommitted,
    [stagedRead.uncommitted, conflicts])
  // The file the CLI asked to see is listed on the side it asked for, also when Git lists it on neither.
  const staged = useMemo(() => withAsked(stagedFiles, asked?.scope === 'staged' ? asked.file : undefined), [stagedFiles, asked])
  const unstaged = useMemo(() => withAsked(unstagedRead.uncommitted, asked?.scope === 'unstaged' ? asked.file : undefined), [unstagedRead.uncommitted, asked])
  const unstagedPaths = useMemo(() => new Set(unstaged.map((file) => file.path)), [unstaged])
  const reading = all === NONE || stagedRead === NONE || unstagedRead === NONE
  const empty = !reading && !comparison && !staged.length && !unstaged.length && !all.committed.length
  // One of the three not read: that is said, rather than that there is nothing.
  const unread = [all, stagedRead, unstagedRead].find((read) => read.unread || read.untrusted) ?? all
  const gitHint = useMissingGitHint(here && empty && !all.base && !lastTurn)
  const notes = lastTurn ? undefined : props.notes
  const comparePicker = (reviewSessionId || branches.length > 0 || commits.length > 0) && (
    <label className="changes-review">
      {t(reviewSessionId ? 'Compare changes with' : 'Compare committed changes with')}
      <select
        value={lastTurn ? LAST_TURN_OPTION : comparisonValue}
        onFocus={requestOptions}
        onChange={(event) => {
          const value = event.currentTarget.value
          setCompared(undefined)
          setTurnScope(value === LAST_TURN_OPTION ? reviewSessionId : undefined)
          if (!value || value === LAST_TURN_OPTION) {
            setChoice(undefined)
          } else if (value.startsWith(SINCE_OPTION)) {
            setChoice({ folder, comparison: { commit: value.slice(SINCE_OPTION.length), since: true } })
          } else if (value.startsWith(COMMIT_OPTION)) {
            setChoice({ folder, comparison: { commit: value.slice(COMMIT_OPTION.length) } })
          } else {
            setChoice({ folder, comparison: value })
          }
        }}
      >
        <option value="">{t('Default comparison')}</option>
        {reviewSessionId && <option value={LAST_TURN_OPTION}>{t('Last turn')}</option>}
        {branches.length > 0 && <optgroup label={t('Local branches')}>
          {branches.map((name) => <option key={name} value={name}>{name}</option>)}
        </optgroup>}
        {commits.length > 0 && <optgroup label={t('Compare since a commit')}>
          {commits.map(({ id, subject }) => <option key={id} value={SINCE_OPTION + id}>{[id.slice(0, 8), subject].filter(Boolean).join(' ')}</option>)}
        </optgroup>}
        {commits.length > 0 && <optgroup label={t('Recent commits')}>
          {commits.map(({ id, subject }) => <option key={id} value={COMMIT_OPTION + id}>{[id.slice(0, 8), subject].filter(Boolean).join(' ')}</option>)}
        </optgroup>}
      </select>
    </label>
  )
  return (
    <FollowContext.Provider value={follow}>
    <ReopenContext.Provider value={reopen}>
    <ShownDiffsContext.Provider value={shownDiffs.current}>
    <ChangesFindScope
      place={`changes\0${folder}`}
      onKeyDown={(e) => {
        // Ctrl+Enter sends the notes still to send, to the one agent working in the folder (with
        // several, the Send notes menu asks which). Only with the keys on the changes themselves:
        // a box being written in, a button or a field keeps its own Enter.
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return
        // Held down, the key repeats: one press sends once, and not again before the first answer.
        if (e.repeat || sending.current) {
          if (e.repeat) e.preventDefault()
          return
        }
        if (e.nativeEvent.isComposing || e.keyCode === 229 || !(e.target instanceof HTMLElement) || e.target.closest('textarea, input, select, button, [contenteditable]')) return
        const unsent = notes?.notes.filter((n) => n.resolved !== true && n.sentAt === undefined) ?? []
        if (!notes || notes.targets.length !== 1 || !unsent.length) return
        e.preventDefault()
        sending.current = true
        void Promise.resolve(notes.send(notes.targets[0]!.id, unsent.map((n) => n.id))).finally(() => {
          sending.current = false
        })
      }}
    >
      {props.reviewSessionId && (
        <ChangesReview key={props.reviewSessionId + ':' + props.folder} sessionId={props.reviewSessionId} folder={props.folder} busy={props.busy} commits={commits} />
      )}
      {reviewSessionId ? comparePicker : null}
      {lastTurn ? <LastTurnChanges key={reviewSessionId + ':' + folder} sessionId={reviewSessionId} folder={folder} busy={props.busy} /> : <>
        <BranchSwitch key={'branch:' + folder} folder={folder} busy={props.busy} working={props.workingFolders} refresh={branchRefresh} tree={props.branchTree} operation={operation}
          onSwitched={() => { refreshSwitched(folder); requestOptions() }} />
        <ChangesTotal folder={folder} room={(all === NONE || old.has(all)) && (staged.length > 0 || unstaged.length > 0)} />
        {/* It asks Git of the whole folder again with each list read: before the first, that would only hold the list up. */}
        {/* With files in any list shown, its room is theirs too: lists shown as last read need not agree. */}
        {all !== NONE && !all.apart && (branches.length > 0 || commits.length > 0 || all.uncommitted.length > 0 || staged.length > 0 || unstaged.length > 0) && <ChangesPublish key={folder}
          folder={folder} draftSessionId={here ? props.draftSessionId : undefined} refresh={all} turn={props.busy} onAskAgent={props.onAskAgent} disabled={indexPending || stale} inOperation={!!operation} onChanged={() => { refreshChanges(folder); requestOptions() }} />}
        {props.notes && <NotesBar notes={props.notes} />}
        {operation && <div className="changes-git-operation">
          <span>{t(operation.kind === 'merge' ? 'Merge in progress' : 'Rebase in progress')}</span>
          {operation.conflicts.length > 0 && props.onAskToResolve && <button type="button" className="mini"
            disabled={indexPending} onClick={() => {
              const message = props.onAskToResolve?.(operation.conflicts)
              setOperationError(message ? { folder, message } : undefined)
            }}>{t('Ask agent to resolve conflicts')}</button>}
          {operation.conflicts.length === 0 && <button type="button" className="mini" disabled={indexPending} onClick={() => void carryOn(operation)}>
            {t(operation.kind === 'merge' ? 'Continue merge' : 'Continue rebase')}
          </button>}
          <button type="button" className="mini" disabled={indexPending} onClick={() => void abort(operation)}>
            {t(operation.kind === 'merge' ? 'Abort merge…' : 'Abort rebase…')}
          </button>
        </div>}
        {operationError?.folder === folder && <p className="changes-note" role="alert">{operationError.message}</p>}
        {reading && <ReadingChanges key={folder} />}
        {empty && (gitHint || !(unread.unread || unread.untrusted)) && <p className="changes-none" role="status">{gitHint ?? t(all.outside ? OUTSIDE : 'No changes')}</p>}
        {!gitHint && <WhyUnread changes={unread} folder={folder} />}
        {indexError?.folder === folder && <p className="changes-note" role="alert">{indexError.message}</p>}
        {here && <FilesBeforeNote key={`kept-${folder}`} owner={changesOwner(folder)} folder={folder} busy={indexPending} discarded onDone={() => refreshChanges(folder)} />}
        {/* Shown once all three are read: one that came in after would push the rows of another down, from under the pointer. */}
        {!reading && <>
          <ChangeGroupList key="staged" folder={props.folder} group="uncommitted" scope="staged" title={t('Staged changes')} files={staged} more={stagedRead.more}
            notes={props.notes}
            // The note's line is one of the file as it is now: a side staged in part has other numbers.
            row={(file) => unstagedPaths.has(file.path) ? { notes: undefined, viewedAs: 'staged' } : {}}
            onOpenFile={here ? props.onOpenFile : undefined}
            onPreviewHtml={here ? props.onPreviewHtml : undefined}
            indexAction={{ stage: false, pending: indexPending || stale, run: (file, hunk) => updateIndex('staged', file, hunk), runAll: (files) => updateAll('staged', files) }} />
          <ChangeGroupList key="unstaged" folder={props.folder} group="uncommitted" scope="unstaged" title={t('Unstaged changes')} files={unstaged} more={unstagedRead.more}
            notes={props.notes}
            // What differs from the last commit is what there is to see of a conflict.
            row={(file) => conflicts?.includes(file.path) ? { scope: 'all', asked: 'unstaged' } : {}}
            conflicts={conflicts}
            onOpenFile={here ? props.onOpenFile : undefined}
            onPreviewHtml={here ? props.onPreviewHtml : undefined}
            indexAction={{
              stage: true, pending: indexPending || stale, run: (file, hunk) => updateIndex('unstaged', file, hunk), runAll: (files) => updateAll('unstaged', files),
              discard, discardAll,
            }} />
        </>}
        {!reviewSessionId && comparePicker}
        {comparison && !committed && <p className="changes-note" role="status">{t('Loading…')}</p>}
        {comparison && committed && !committed.base && <p className="changes-note">{t(commit ? 'Could not show this commit.' : 'Could not compare with this branch.')}</p>}
        {commit && !sinceCommit && committed?.base === commit && committed.selectedCommit &&
          <CommitDetails key={commit} details={committed.selectedCommit} />}
        {comparison && committed?.base && !committed.committed.length && <p className="changes-note">{t('No committed changes for this comparison.')}</p>}
        {comparison && props.notes?.notes.some((note) => note.group === 'committed') && (
          <p className="changes-note">{t('Review notes on committed changes are shown with the default comparison.')}</p>
        )}
        {committed && <ChangeGroupList
          key={comparisonValue}
          folder={props.folder}
          group="committed"
          comparison={comparison}
          title={commit ? t(sinceCommit ? 'Changes since {commit}' : 'Changes in {commit}', { commit: commit.slice(0, 8) }) :
            committed.base ? t('Committed on this branch (since {base})', { base: committed.base }) : t('Committed on this branch')}
          files={committed.committed}
          notes={comparison ? undefined : props.notes}
          onOpenFile={here ? props.onOpenFile : undefined}
        />}
        {/* No remote's default branch nor a local main to count from, or a shallow clone without it. */}
        {!reading && !gitHint && !comparison && !all.base && !all.unread && !all.outside && <p className="changes-note">{t('What the branch committed cannot be told: no base branch to compare with was found')}</p>}
      </>}
    </ChangesFindScope>
    </ShownDiffsContext.Provider>
    </ReopenContext.Provider>
    </FollowContext.Provider>
  )
}

function CommitDetails({ details }: { details: NonNullable<BranchChanges['selectedCommit']> }) {
  const { subject, body, author, authoredAt } = details
  const when = new Date(authoredAt)
  const long = body.length > 220 || body.split('\n', 5).length > 4
  const text = <p dir="auto">{body}</p>
  return <article className="selected-commit" aria-label={t('Commit message')}>
    {subject && <strong dir="auto">{subject}</strong>}
    <div><bdi>{author}</bdi> · <time dateTime={when.toISOString()}>{when.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
    {body && (long ? <details><summary>{t('Commit message')}</summary>{text}</details> : text)}
  </article>
}

/** The changes of all the folders of a project, under a heading for each; a folder's own view, where it is committed, is a click on its heading. */
export function AllChanges(props: { folders: readonly { path: string; name: string }[]; busy: boolean; onFolder: (folder: string) => void; onOpenFile: (path: string, keep: boolean, position?: FileLinkPosition) => void }) {
  return (
    <ChangesFindScope place={`changes\0${props.folders.map((f) => f.path).join('\0')}`} onKeyDown={() => {}}>
      {props.folders.map((f) => <FolderChanges key={f.path} folder={f.path} name={f.name} busy={props.busy} onFolder={props.onFolder} onOpenFile={props.onOpenFile} />)}
    </ChangesFindScope>
  )
}

function FolderChanges(props: { folder: string; name: string; busy: boolean; onFolder: (folder: string) => void; onOpenFile: (path: string, keep: boolean, position?: FileLinkPosition) => void }) {
  const { folder } = props
  const changes = useChanges(folder)
  const open = isHere(folder) ? props.onOpenFile : undefined
  useLookAgain(folder, props.busy)
  return (
    <section className="changes-place" aria-label={props.name}>
      <h2><button type="button" title={t('Show only {folder}', { folder })} onClick={() => props.onFolder(folder)}>{props.name}</button></h2>
      <ChangesTotal folder={folder} />
      {changes === NONE ? <ReadingChanges /> : changes.untrusted || changes.apart || changes.unread ? <WhyUnread changes={changes} folder={props.folder} />
        : !changes.uncommitted.length && !changes.committed.length && <p className="changes-none" role="status">{t(changes.outside ? OUTSIDE : 'No changes')}</p>}
      <ChangeGroupList folder={folder} group="uncommitted" title={t('Not committed')} files={changes.uncommitted} more={changes.more} onOpenFile={open} />
      <ChangeGroupList folder={folder} group="committed" title={changes.base ? t('Committed on this branch (since {base})', { base: changes.base }) : t('Committed on this branch')} files={changes.committed} onOpenFile={open} />
    </section>
  )
}

function LastTurnChanges(props: { sessionId: string; folder: string; busy: boolean }) {
  const { sessionId, folder, busy } = props
  // Undefined until it is known.
  const [kept, setKept] = useState<FilesBefore | null>()
  return <>
    {isHere(folder) && <FilesBeforeNote owner={sessionId} folder={folder} busy={busy} turn onKept={setKept} onDone={() => refreshChanges(folder)} />}
    <RecordedTurn {...props} kept={kept} />
  </>
}

/** `kept`: what an undone turn's files held, with a way to redo it: that turn is not to be undone again meanwhile. */
function RecordedTurn({ sessionId, folder, busy, kept }: { sessionId: string; folder: string; busy: boolean; kept?: FilesBefore | null }) {
  const [turn, setTurn] = useState<CodexTurnDiff | null>()
  useEffect(() => {
    let live = true
    let generation = 0
    const load = () => {
      const requested = ++generation
      setTurn(undefined)
      const settle = (value: CodexTurnDiff | null) => {
        if (live && requested === generation) setTurn(value)
      }
      void window.oyakata.codexTurnDiff(sessionId).then(settle, () => settle(null))
    }
    const off = window.oyakata.onCodexTurnDiff((id) => { if (id === sessionId) load() })
    load()
    return () => { live = false; off() }
  }, [sessionId])
  const diff = turn?.status === 'ready' ? turn.diff : null
  const parsed = useMemo(() => diff ? turnDiffFiles(diff) : null, [diff])
  const [undoing, setUndoing] = useState(false)
  const [said, setSaid] = useState<{ turnId: string; words: string } | null>(null)
  const undo = async (turnId: string, files: readonly BranchFile[]) => {
    const names = (paths: readonly string[]) => someNames(paths, 10, '\n')
    if (!confirm([t('Undo the changes of the last turn?'), names(files.map((file) => file.path)), t('Only the lines Codex edited go back. Other changes stay, and what shell commands changed is not undone.'),
      t('What the files hold now is kept on this computer for {n} days, so you can undo this.', { n: FILES_KEPT_DAYS })].join('\n\n'))) return
    setUndoing(true)
    setSaid(null)
    let words = ''
    try {
      let result = await window.oyakata.undoCodexTurn(sessionId, turnId)
      if (typeof result === 'object' && 'unkept' in result) {
        if (!confirm([t('What these files hold now could not be kept, so it cannot be brought back:'), names(result.unkept.map((path) => shortPath(path, folder))), t("Undo the turn's changes anyway?")].join('\n\n'))) return
        result = await window.oyakata.undoCodexTurn(sessionId, turnId, true)
      }
      if (result === 'nothing') words = t("The turn's changes are already undone.")
      else if (result === 'gone') words = t('The last turn is not the one shown any more. Nothing was undone.')
      else if (result === 'failed') words = t("The turn's changes could not be undone.")
      else if ('clashing' in result) words = `${t('Nothing was undone. These files were changed in the same places after the turn:')} ${someNames(result.clashing, 10, ', ')}`
      else if ('cannot' in result) words = `${t('Nothing was undone. The record does not hold enough to undo these files:')} ${someNames(result.cannot, 10, ', ')}`
    } catch {
      words = t("The turn's changes could not be undone.")
    } finally {
      setUndoing(false)
      if (words) setSaid({ turnId, words })
      refreshChanges(folder)
    }
  }
  if (busy || turn?.status === 'working') return <p className="changes-note" role="status">{t('Wait for the current turn to finish.')}</p>
  if (turn === undefined) return <p className="changes-note" role="status">{t('Loading…')}</p>
  if (!turn || turn.status === 'unavailable') return <p className="changes-note">{t('No recorded diff for this turn.')}</p>
  if (turn.status === 'too-large') return <p className="changes-note">{t('The recorded turn diff is too large to show.')}</p>
  if (!diff) return <p className="changes-none">{t('No changes')}</p>
  return <>
    {parsed && isHere(folder) && kept !== undefined && kept?.turnId !== turn.turnId && <div className="turn-undo">
      <button type="button" className="mini" disabled={undoing} onClick={() => void undo(turn.turnId, parsed.files)}>{t("Undo this turn's changes…")}</button>
    </div>}
    {said?.turnId === turn.turnId && <p className="changes-note" role="alert">{said.words}</p>}
    {parsed && <ChangeGroupList key={turn.turnId} folder={folder} group="committed" title={t('Last turn')} files={parsed.files} patches={parsed.patches} operations={parsed.operations} />}
    {parsed?.more && <p className="changes-note">{t('Some changes in this turn cannot be shown.')}</p>}
  </>
}

const REVIEW_ERROR: Record<Exclude<CodexReviewResult, 'started'>, string> = {
  busy: 'Wait for the current turn to finish.',
  'not-ready': 'The Codex chat is not ready yet.',
  'permissions-pending': 'Use the selected permissions in a chat turn before starting a review.',
  failed: 'Codex could not start the review.',
}

const CUSTOM_REVIEW = 'custom:'
const reviewDrafts = keptWords('oyakata.codexReviewInstructions')
const reviewDraftChanges = createListeners()

function ChangesReview(props: { sessionId: string; folder: string; busy: boolean; commits: ComparisonCommit[] }) {
  const [open, setOpen] = useState(false)
  const [branches, setBranches] = useState<string[] | null | undefined>(undefined)
  const [scope, setScope] = useState('')
  const instructions = useSyncExternalStore(reviewDraftChanges.subscribe, () => reviewDrafts.get(props.sessionId) ?? '')
  const writeInstructions = (words: string) => {
    if (words) reviewDrafts.set(props.sessionId, words)
    else reviewDrafts.delete(props.sessionId)
    reviewDraftChanges.tell()
  }
  const custom = scope === CUSTOM_REVIEW
  const commit = scope.startsWith(COMMIT_OPTION) ? scope.slice(COMMIT_OPTION.length) : undefined
  const missing = commit && !props.commits.some((c) => c.id === commit)
  const ready = custom ? !!instructions.trim() : !missing
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let current = true
    setBranches(undefined)
    void window.oyakata.worktreeStartingPoints(props.folder).then(
      (points) => { if (current) setBranches(points?.branches ?? null) },
      () => { if (current) setBranches(null) },
    )
    return () => { current = false }
  }, [open, props.folder])

  const start = async () => {
    setStarting(true)
    setError('')
    try {
      const result = await window.oyakata.codexReview(props.sessionId, custom ? { type: 'custom', instructions }
        : commit ? { type: 'commit', sha: commit } : scope || null)
      if (result === 'started') {
        if (custom && reviewDrafts.get(props.sessionId) === instructions) writeInstructions('')
        setOpen(false)
      } else setError(REVIEW_ERROR[result])
    } catch {
      setError(REVIEW_ERROR.failed)
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="changes-review">
      {!open ? (
        <button className="mini" disabled={props.busy} onClick={() => { setScope(instructions ? CUSTOM_REVIEW : ''); setError(''); setOpen(true) }}>
          {t('Review with Codex')}
        </button>
      ) : (
        <>
          {branches === undefined && <span>{t('Checking…')}</span>}
          {branches === null && <span>{t('No Git repository found.')}</span>}
          {branches && (
            <label>
              {t('Review scope')}
              <select value={scope} onChange={(e) => { setScope(e.currentTarget.value); setError('') }} disabled={starting}>
                <option value="">{t('Uncommitted changes')}</option>
                <option value={CUSTOM_REVIEW}>{t('Write instructions')}</option>
                {missing && commit && <option value={scope} disabled>{commit.slice(0, 8)}</option>}
                <optgroup label={t('Compare with a branch')}>
                  {branches.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
                </optgroup>
                {props.commits.length > 0 && <optgroup label={t('Recent commits')}>
                  {props.commits.map(({ id, subject }) => <option key={id} value={COMMIT_OPTION + id}>{id.slice(0, 8)} {subject}</option>)}
                </optgroup>}
              </select>
            </label>
          )}
          {missing && <span role="alert">{t('This commit is no longer in the list. Choose another review scope.')}</span>}
          {branches && custom && <textarea aria-label={t('Write instructions')} rows={3} dir="auto" maxLength={REVIEW_INSTRUCTIONS_MAX}
            value={instructions} onChange={(e) => writeInstructions(e.currentTarget.value)} disabled={starting} />}
          {error && <span role="alert">{t(error)}</span>}
          <div className="changes-review-actions">
            {branches && <button className="mini" disabled={!ready || starting || props.busy} onClick={() => void start()}>{t('Start review')}</button>}
            <button className="mini" disabled={starting} onClick={() => setOpen(false)}>{t('Cancel')}</button>
          </div>
        </>
      )}
    </div>
  )
}

/** `line`: where it starts, to name it by. */
type SelectedHunk = { revision: string; index: number; line: number }
type IndexAction = {
  stage: boolean
  pending: boolean
  run: (file: BranchFile, hunk?: SelectedHunk) => Promise<boolean>
  discard?: (file: BranchFile, hunk?: SelectedHunk) => Promise<boolean>
  runAll: (files: readonly BranchFile[]) => Promise<void>
  discardAll?: (files: readonly BranchFile[]) => Promise<void>
}

/** `onDone`: told the revision of the diff once one of its hunks was staged, unstaged or discarded. */
function hunkControls(file: BranchFile, diff: ChangePatch, action: IndexAction, onDone: (revision: string) => void): ReadonlyMap<number, ReactNode> | undefined {
  const revision = diff.hunkRevision
  if (!revision) return undefined
  const controls = new Map<number, ReactNode>()
  const act = (doing: Promise<boolean> | undefined) => void doing?.then((done) => { if (done) onDone(revision) })
  diff.lines.forEach((line, offset) => {
    if (line.kind === 'gap' || (offset && diff.lines[offset - 1]?.kind !== 'gap')) return
    const hunk = { revision, index: controls.size, line: line.newNo ?? line.oldNo ?? 1 }
    const label = t(action.stage ? 'Stage hunk from line {line}' : 'Unstage hunk from line {line}', { line: hunk.line })
    const discardLabel = t('Discard hunk from line {line}', { line: hunk.line })
    controls.set(offset, <span className="changes-hunk-control">
      <button className="mini" aria-label={label} title={label} disabled={action.pending} onClick={() => act(action.run(file, hunk))}>
        {t(action.stage ? 'Stage hunk' : 'Unstage hunk')}
      </button>
      {action.discard && <button className="mini" aria-label={discardLabel} title={discardLabel} disabled={action.pending} onClick={() => act(action.discard?.(file, hunk))}>
        {t('Discard hunk…')}
      </button>}
    </span>)
  })
  return controls
}

type ContextState = {
  requestKey: string
  revision: string
  revealed: ReadonlyMap<number, readonly DiffLine[]>
  waiting?: number
  failed?: number
}

function displayContext(base: readonly DiffLine[], gaps: NonNullable<ChangePatch['unchanged']>['gaps'], revealed?: ContextState['revealed']) {
  const byRow = new Map(gaps.map((gap) => [gap.row, gap.count]))
  const lines: DiffLine[] = []
  const originalRows = new Map<number, number>()
  const gapRows: { row: number; at: number; count: number }[] = []
  const addGap = (row: number, count: number) => {
    if (count <= 0) return
    gapRows.push({ row, at: lines.length, count })
    lines.push({ kind: 'gap', text: '' })
  }
  for (let row = 0; row <= base.length; row++) {
    const count = byRow.get(row)
    const extra = revealed?.get(row) ?? []
    if (count !== undefined) {
      if (row === 0) addGap(row, count - extra.length)
      lines.push(...extra)
      if (row !== 0) addGap(row, count - extra.length)
    }
    const line = base[row]
    if (!line || (line.kind === 'gap' && count !== undefined)) continue
    originalRows.set(row, lines.length)
    lines.push(line)
  }
  return { lines, originalRows, gapRows }
}

interface ChangedFolder {
  files: BranchFile[]
  folders: Map<string, ChangedFolder>
}

function changedTree(files: readonly BranchFile[]): ChangedFolder {
  const root: ChangedFolder = { files: [], folders: new Map() }
  for (const file of files) {
    let node = root
    for (const name of file.path.split('/').slice(0, -1)) {
      let child = node.folders.get(name)
      if (!child) {
        child = { files: [], folders: new Map() }
        node.folders.set(name, child)
      }
      node = child
    }
    node.files.push(file)
  }
  return root
}

function ChangedTreeRows({ node, fileRow }: { node: ChangedFolder; fileRow: (file: BranchFile) => ReactNode }) {
  return <>
    {[...node.folders].map(([name, child]) => (
      <li key={name}>
        <details className="changes-folder" open>
          <summary title={name}>{name}</summary>
          <ul><ChangedTreeRows node={child} fileRow={fileRow} /></ul>
        </details>
      </li>
    ))}
    {node.files.map(fileRow)}
  </>
}

/** The two sides of what is not committed yet. */
type IndexSide = 'staged' | 'unstaged'
/** `asked` is the side a row answers to when its diff is not of that side. */
type RowAs = { scope?: UncommittedScope; notes?: ChangesNotes; viewedAs?: string; asked?: IndexSide }

/** The list with the file the CLI asked to see in it, whether Git lists it or not. */
function withAsked(files: readonly BranchFile[], asked: BranchFile | undefined): readonly (BranchFile & { cliPreviewOnly?: boolean })[] {
  if (!asked) return files
  const listed = files.find((file) => file.path === asked.path)
  return listed ? files.map((file) => file === listed ? { ...file, cliPreviewOnly: false } : file) : [{ ...asked, cliPreviewOnly: true }, ...files]
}

function ChangeGroupList(props: { folder: string; group: ChangeGroup; scope?: UncommittedScope; comparison?: ChangesComparison; title: string; files: readonly BranchFile[]; more?: boolean; notes?: ChangesNotes; indexAction?: IndexAction; conflicts?: readonly string[]; patches?: ReadonlyMap<string, RecordedPatch | null>; operations?: ReadonlyMap<string, TurnDiffOperation>; onOpenFile?: (path: string, keep: boolean, position?: FileLinkPosition) => void; onPreviewHtml?: (path: string) => void
  /** What one file's row does otherwise than the rest of the list. */
  row?: (file: BranchFile) => RowAs }) {
  const tree = useMemo(() => changedTree(props.files), [props.files])
  const marks = useViewedMarks()
  const viewedCount = props.files.filter((f) => stillViewed(marks[viewedKey(props.folder, props.row?.(f).viewedAs ?? props.group, f)], f)).length
  if (!props.files.length) return null
  const action = props.indexAction
  // So is a submodule with changes only inside it, which Git stages nothing of. One that clashes is left out: staged, it would count as resolved, and discarded, what was resolved so far would be lost.
  const all = action ? props.files.filter((file) => !file.insideOnly && !props.conflicts?.includes(file.path) && !('cliPreviewOnly' in file && file.cliPreviewOnly)) : []
  const discardable = action?.discardAll ? all.filter((file) => !file.oldPath) : []
  return (
    <section className="changes-group" aria-label={props.title}>
      <div className="changes-group-head">
        <h3>
          {props.title} <span className="changes-count">{props.more ? `${props.files.length}+` : props.files.length}</span>
          {viewedCount > 0 && <span className="changes-count changes-viewed-count">{t('{viewed} / {count} files viewed', { viewed: viewedCount, count: props.files.length })}</span>}
        </h3>
        {action && all.length > 0 && <button type="button" className="mini" disabled={action.pending} onClick={() => void action.runAll(all)}>{t(action.stage ? 'Stage all' : 'Unstage all')}</button>}
        {discardable.length > 0 && <button type="button" className="mini" disabled={action?.pending} onClick={() => void action?.discardAll?.(discardable)}>{t('Discard all…')}</button>}
      </div>
      <ul>
        <ChangedTreeRows node={tree} fileRow={(f) => (
          <ChangedFileRow key={JSON.stringify([props.folder, f.oldPath, f.path])} folder={props.folder} group={props.group} scope={props.scope} comparison={props.comparison} file={f} notes={props.notes} indexAction={props.indexAction} conflicted={props.conflicts?.includes(f.path)}
            recorded={props.patches ? props.patches.get(f.path) ?? null : undefined} operation={props.operations?.get(f.path)}
            onOpenFile={props.onOpenFile} onPreviewHtml={props.onPreviewHtml} {...props.row?.(f)} />
        )} />
      </ul>
    </section>
  )
}

function ImageComparison({ folder, group, scope, comparison, file }: { folder: string; group: ChangeGroup; scope?: UncommittedScope; comparison?: ChangesComparison; file: BranchFile }) {
  const [pair, setPair] = useState<ImageChange | null>()
  const [mode, setMode] = useState('side-by-side')
  const [position, setPosition] = useState(50)
  useEffect(() => {
    let live = true
    void window.oyakata.changeImages(folder, group, file.path, file.oldPath, scope, comparison).then(
      (value) => { if (live) setPair(value) },
      () => { if (live) setPair(null) },
    )
    return () => { live = false }
  }, [folder, group, scope, comparison, file])
  if (!pair) return <p className="changes-note">{pair === undefined ? t('Loading…') : t('Image preview unavailable')}</p>
  const { before, after } = pair
  const canCompare = before && after && before !== 'unavailable' && after !== 'unavailable'
  const layered = canCompare && mode !== 'side-by-side'
  return <>
    {canCompare && <div className="change-image-tools">
      <select aria-label={t('Image comparison mode')} value={mode} onChange={(e) => setMode(e.currentTarget.value)}>
        <option value="side-by-side">{t('Side by side')}</option>
        <option value="swipe">{t('Swipe')}</option>
        <option value="overlay">{t('Overlay')}</option>
      </select>
      {layered && <input type="range" min="0" max="100" value={position}
        aria-label={t(mode === 'swipe' ? 'Reveal after image' : 'After image opacity')}
        onChange={(e) => setPosition(e.currentTarget.valueAsNumber)} />}
    </div>}
    {layered ? <div className="change-image-layers">
      <img src={before} alt={t('Before')} style={mode === 'swipe'
        ? { clipPath: `inset(0 0 0 ${position}%)` }
        : undefined} />
      <img src={after} alt={t('After')} style={mode === 'swipe'
        ? { clipPath: `inset(0 ${100 - position}% 0 0)` }
        : { opacity: position / 100 }} />
    </div> : <div className="change-images">{(['before', 'after'] as const).map((side) => {
      const url = pair[side]
      const label = side === 'before' ? t('Before') : t('After')
      return url && <figure key={side}><figcaption>{label}</figcaption>
        {url === 'unavailable' ? <span>{t('Image preview unavailable')}</span> : <img src={url} alt={label} />}
      </figure>
    })}</div>}
  </>
}

const CONFLICT_LABELS = { base: 'Common ancestor', current: 'Current version', incoming: 'Incoming version' } as const

function ConflictVersions({ versions }: { versions: ChangeConflict }) {
  return <section className="changes-conflict" aria-label={t('Merge conflict')}>
    <h4>{t('Merge conflict')}</h4>
    {(['base', 'current', 'incoming'] as const).map((side) => {
      const version = versions[side]
      return <details key={side}>
        <summary>{t(CONFLICT_LABELS[side])}</summary>
        {typeof version === 'object' ? <pre>{version.text}</pre> :
          <p>{t(version === 'absent' ? 'File absent in this version' : 'Version unavailable')}</p>}
      </details>
    })}
  </section>
}

function ChangedFileRow(props: { folder: string; group: ChangeGroup; scope?: UncommittedScope; comparison?: ChangesComparison; file: BranchFile; notes?: ChangesNotes; indexAction?: IndexAction; conflicted?: boolean; recorded?: RecordedPatch | null; operation?: TurnDiffOperation; onOpenFile?: (path: string, keep: boolean, position?: FileLinkPosition) => void; onPreviewHtml?: (path: string) => void; viewedAs?: string; asked?: IndexSide }) {
  const { file, notes, indexAction, recorded, onOpenFile, onPreviewHtml } = props
  const image = recorded === undefined && /\.(png|jpe?g)$/i.test(file.path) && Boolean(file.binary || file.uncounted)
  const canOpen = !!onOpenFile
  const html = recorded === undefined && isHere(props.folder) && /\.html?$/i.test(file.path)
  const [asPages, setAsPages] = useState(false)
  const requested = 'cliPreviewOnly' in file
  const action = file.insideOnly || (requested && file.cliPreviewOnly === true) ? undefined : indexAction
  const rowKey = JSON.stringify([props.folder, props.group, props.scope, props.comparison, file.path])
  const reopen = useContext(ReopenContext) as Set<string>
  const [shown, setShown] = useState(() => requested || reopen.has(rowKey))
  useEffect(() => {
    reopen.delete(rowKey)
    if (shown) keepRecent(openRows, rowKey, props.folder, OPEN_ROWS)
    else openRows.delete(rowKey)
  }, [shown, rowKey, reopen, props.folder])
  const follow = useContext(FollowContext)
  useEffect(() => {
    if (!follow?.take(file.path)) return
    setShown(true)
    if (follow.root) noteOpened({ root: follow.root, folder: follow.folder, path: file.path })
  }, [follow, file.path])
  const toggle = () => {
    setShown(!shown)
    if (shown) noteClosed(file.path, follow?.root)
    else if (follow?.root) noteOpened({ root: follow.root, folder: follow.folder, path: file.path })
  }
  const pending = useContext(RequestedChangeContext)
  const showRequested = props.group === 'uncommitted' && pending?.request.folder === props.folder &&
    pending.request.scope === (props.asked ?? props.scope) && pending.request.file.path === file.path ? pending.shown : undefined
  useEffect(() => {
    if (!showRequested) return
    setShown(true)
    // Asked for from outside: brought into view, whatever place the list was being read at.
    row.current?.scrollIntoView({ block: 'nearest' })
    showRequested()
  }, [showRequested])
  const [ignoreTrim, setIgnoreTrim] = useState(false)
  // Where its two sides are left to choose from, in the editor (another machine's files are not opened to edit).
  const [places, setPlaces] = useState<ConflictPlaces | null>(null)
  const canResolve = !!props.conflicted && canOpen
  useEffect(() => {
    if (!canResolve) return setPlaces(null)
    let live = true
    const settle = (found: ConflictPlaces | null) => { if (live) setPlaces(found) }
    const look = () => void window.oyakata.conflictPlaces(props.folder, file.path).then(settle, () => settle(null))
    look()
    // Resolving them one by one changes the file, not what Git says of it: it is counted again as it is written.
    const stop = watchFolder(props.folder, look)
    return () => {
      live = false
      stop()
    }
  }, [canResolve, props.folder, file])
  const row = useRef<HTMLLIElement>(null)
  const lineInSight = useRef<(() => number | undefined) | null>(null)
  const openHere = (path: string) => {
    // The file is opened where its diff is being read; one shown as a page or an image, at its top.
    const line = row.current?.querySelector('.diff') ? lineInSight.current?.() : undefined
    onOpenFile?.(path, true, line === undefined ? undefined : { line, column: 1 })
  }
  const [openPath, setOpenPath] = useState<string | null>(null)
  useEffect(() => {
    // The path of before stays while it is asked for again: the button must not go from under the pointer.
    if (!shown || !canOpen) return setOpenPath(null)
    let live = true
    void window.oyakata.changeFilePath(props.folder, file.path).then((path) => { if (live) setOpenPath(path) }, () => {})
    return () => { live = false }
  }, [shown, props.folder, file, canOpen])
  // The line a note is being written on, if any.
  const [writing, setWriting] = useState<DiffLine | null>(null)
  const fileNotes = notes ? notes.notes.filter((n) => n.group === props.group && n.file === file.path) : []
  const requestKey = JSON.stringify([props.folder, props.group, file.path, file.oldPath, props.scope, props.comparison])
  const [conflict, setConflict] = useState<ChangeConflict>()
  useEffect(() => {
    if (!shown || file.untracked || props.group !== 'uncommitted') return setConflict(undefined)
    let live = true
    void readingChanges(props.folder, window.oyakata.changeConflict(props.folder, file.path)).then(
      (versions) => { if (live) setConflict(versions ?? undefined) },
      () => { if (live) setConflict(undefined) },
    )
    return () => { live = false }
  }, [shown, file, props.folder, props.group])
  // A diff one of whose hunks was just staged or discarded: its other buttons wait for the one read anew.
  const [spent, setSpent] = useState<string>()
  const [liveDiff, setDiff] = useState<{ requestKey: string; file: BranchFile; result: ChangePatch | null }>()
  const sameDiff = liveDiff?.requestKey === requestKey ? liveDiff : undefined
  const fresh = sameDiff?.file === file
  // Keep the diff in place while a list refresh reads it again. Its hunks can be pressed meanwhile: Git is given
  // the revision they were shown in, and one that has changed since is refused.
  const diff = recorded === undefined ? sameDiff?.result ?? (fresh ? null : undefined) : recorded
  // What is done to the whole file is asked of the diff as it is shown.
  const shownDiffs = useContext(ShownDiffsContext)
  const sideShown = shown && recorded === undefined && action && sameDiff?.result ? (action.stage ? 'unstaged' : 'staged') : undefined
  const shownResult = sameDiff?.result
  useEffect(() => {
    if (!sideShown) return
    const key = `${sideShown}\0${file.path}`
    const check = async () => {
      const now = await window.oyakata.changeDiff(props.folder, props.group, file.path, file.oldPath, props.scope, props.comparison).catch(() => null)
      if (JSON.stringify(now) === JSON.stringify(shownResult)) return true
      if (now) setDiff({ requestKey, file, result: now })
      return false
    }
    shownDiffs.set(key, check)
    return () => { if (shownDiffs.get(key) === check) shownDiffs.delete(key) }
  }, [sideShown, shownResult, shownDiffs, file, requestKey, props.folder, props.group, props.scope, props.comparison])
  // The line a note being written is on now, its words kept under that number from here.
  const noteLine = (among: readonly DiffLine[], note: { line: number; text?: string }) => {
    const line = lineOfNote(among, note)
    if (!line || line.newNo === note.line) return line
    if (!moveNote(props.folder, props.group, file.path, { line: note.line, text: line.text }, line.newNo!)) return undefined
    // It comes there by itself: it does not take the keys.
    cameBack.current = true
    return line
  }
  // One left unfinished before the app was opened again, or its file folded, is open again.
  const looked = useRef(false)
  useEffect(() => {
    if (looked.current || !notes || !diff) return
    looked.current = true
    const lines = unfinishedNoteLines(props.folder, props.group, file.path)
    // One still on its number first, then one whose lines moved.
    const own = lines.find((n) => diff.lines.some((l) => l.newNo === n.line && (n.text === undefined || n.text === l.text)))
    let line: DiffLine | undefined
    for (const note of own ? [own] : lines) if ((line = noteLine(diff.lines, note))) break
    if (line) setWriting((now) => now ?? line)
  }, [diff, notes, props.folder, props.group, file.path])
  // The lines stay as they are while a note is written on one of them, and are read again after.
  const noteOpen = writing !== null
  const hasDiff = !!sameDiff?.result
  // Not once the diff shown has lost that line: there is no box then. What is written is kept, and the
  // box is back with its line, without taking the keys from where they are by then.
  const [lineGone, setLineGone] = useState(false)
  const cameBack = useRef(false)
  const waits = noteOpen && hasDiff && !lineGone
  useEffect(() => {
    if (!shown || image || recorded !== undefined || waits) return
    let live = true
    const settle = (result: ChangePatch | null) => {
      if (live) setSpent(undefined)
      // Read the same again, it is the one there: nothing is drawn or searched anew.
      if (live) setDiff((was) => ({ requestKey, file, result: was?.requestKey === requestKey && JSON.stringify(was.result) === JSON.stringify(result) ? was.result : result }))
    }
    void readingChanges(props.folder, window.oyakata.changeDiff(props.folder, props.group, file.path, file.oldPath, props.scope, props.comparison)).then(settle, () => settle(null))
    return () => {
      live = false
    }
  }, [shown, props.folder, props.group, props.scope, props.comparison, file, requestKey, image, recorded, waits])
  // Marked "viewed": folded, and unmarked as soon as the file's counts or lines are not what they were.
  const marks = useViewedMarks()
  const viewKey = viewedKey(props.folder, props.viewedAs ?? props.group, file)
  const mark = marks[viewKey]
  const linesHash = fresh && diff ? viewedLinesHash(diff.lines) : undefined
  const viewed = stillViewed(mark, file, linesHash)
  useEffect(() => {
    if (!mark) return
    if (!viewed) setViewed(viewKey, null)
    else if (linesHash && !mark.lines) setViewed(viewKey, { ...mark, lines: linesHash })
  }, [mark, viewed, linesHash, viewKey])
  const toggleViewed = () => {
    if (viewed) {
      setViewed(viewKey, null)
      return
    }
    setViewed(viewKey, linesHash ? { sig: viewedSignature(file), lines: linesHash } : { sig: viewedSignature(file) })
    setShown(false)
  }
  const truncated = !!diff && diff.lines.filter((line) => line.kind === 'add' || line.kind === 'del').length < diff.added + diff.removed
  const hideTrim = ignoreTrim && !truncated
  const baseLines = useMemo(() => diff && (hideTrim ? withoutTrimChanges(diff.lines) : diff.lines), [diff, hideTrim])
  const unchanged = !hideTrim && recorded === undefined ? sameDiff?.result?.unchanged : undefined
  const [context, setContext] = useState<ContextState>()
  // A list refresh can reread the same patch. Keep the expansion for that exact file and revision.
  const visibleContext = context?.requestKey === requestKey && context.revision === unchanged?.revision ? context : undefined
  const revealed = visibleContext?.revealed
  const rows = useMemo(() => baseLines && unchanged ? displayContext(baseLines, unchanged.gaps, revealed) : undefined, [baseLines, unchanged, revealed])
  const lines = rows?.lines ?? baseLines
  useEffect(() => {
    const at = writing !== null && lines ? noteLine(lines, { line: writing.newNo!, text: writing.text }) : undefined
    const gone = writing !== null && !!lines && !at
    if (gone) cameBack.current = true
    else if (at && at.newNo !== writing!.newNo) setWriting(at)
    setLineGone(gone)
  }, [writing, lines])
  const showUnchanged = async (row: number) => {
    if (!diff || !unchanged || visibleContext?.waiting !== undefined) return
    const previous = revealed?.get(row) ?? []
    const waiting: ContextState = { requestKey, revision: unchanged.revision, revealed: revealed ?? new Map(), waiting: row }
    setContext(waiting)
    const result = await window.oyakata.changeDiff(props.folder, props.group, file.path, file.oldPath, props.scope, props.comparison,
      { revision: unchanged.revision, row, shown: previous.length }).catch(() => null)
    setContext((current) => {
      if (current !== waiting) return current
      const extra = result?.revealed
      if (!extra?.length) return { requestKey, revision: unchanged.revision, revealed: waiting.revealed, failed: row }
      const updated = new Map(waiting.revealed)
      updated.set(row, row === 0 ? [...extra, ...previous] : [...previous, ...extra])
      return { requestKey, revision: unchanged.revision, revealed: updated }
    })
  }
  let controls = !hideTrim && action && diff ? hunkControls(file, diff, spent && spent === sameDiff?.result?.hunkRevision ? { ...action, pending: true } : action, setSpent) : undefined
  if (rows) {
    const mapped = new Map<number, ReactNode>()
    for (const [row, control] of controls ?? []) {
      const at = rows.originalRows.get(row)
      if (at !== undefined) mapped.set(at, control)
    }
    for (const gap of rows.gapRows) {
      mapped.set(gap.at, <button type="button" className="mini"
        disabled={visibleContext?.waiting !== undefined}
        onClick={() => void showUnchanged(gap.row)}>
        {visibleContext?.waiting === gap.row ? t('Loading…') : visibleContext?.failed === gap.row ? t('Could not show unchanged lines. Try again.') :
          t('Show unchanged lines ({n} hidden)', { n: gap.count })}
      </button>)
    }
    controls = mapped
  }
  const find = useContext(ChangesFindContext)
  const register = find?.register
  const registerOpen = find?.registerOpen
  const collapseVersion = find?.collapseVersion
  const hit = find?.match?.diff.row === row.current ? find?.match : undefined
  useLayoutEffect(() => {
    if (row.current && lines?.length) return register?.({ row: row.current, lines })
  }, [lines, register])
  const step = hit?.step
  useLayoutEffect(() => {
    if (!step) return
    for (let parent = row.current?.parentElement; parent && !parent.classList.contains('changes-group'); parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement && parent.classList.contains('changes-folder')) parent.open = true
    }
    row.current?.querySelector('.diff-find-hit')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    setShown(true)
  }, [step])
  useEffect(() => { if (shown) return registerOpen?.() }, [shown, registerOpen])
  // Only when Collapse all diffs is pressed, not as the row first shows (it may have been opened as it did).
  const collapsedAt = useRef(collapseVersion)
  useLayoutEffect(() => {
    if (collapsedAt.current === collapseVersion) return
    collapsedAt.current = collapseVersion
    setShown(false)
    forgetOpened()
  }, [collapseVersion])
  const name = file.path.split('/').pop() || file.path
  const dir = file.path.slice(0, file.path.length - name.length)
  const canDiscard = action?.discard && !file.oldPath && !props.conflicted
  const actionLabel = action && t(action.stage ? 'Stage {file}' : 'Unstage {file}', { file: file.path })
  const difference = diff === undefined ? (
    <p className="changes-note">{t('Loading…')}</p>
  ) : diff && lines ? (
    <>
      {action && 'hunkTooLarge' in diff && diff.hunkTooLarge === true && <p className="changes-note">{t('Hunk actions are unavailable when the index version exceeds 1 MiB.')}</p>}
      <DiffView
        lines={lines}
        ignoreTrim={hideTrim}
        trimUnavailable={truncated}
        onToggleIgnoreTrim={() => setIgnoreTrim((hidden) => !hidden)}
        findMatch={hit}
        lineInSight={lineInSight}
        lineControls={controls}
        notes={
          notes && {
            onAdd: (line) => { cameBack.current = false; setWriting(line) },
            under: (line) => <LineNotes line={line} notes={fileNotes} writing={writing} left={cameBack.current} onDone={() => setWriting(null)} all={notes} folder={props.folder} group={props.group} file={file.path} />,
          }
        }
      />
      {hideTrim && action && <p className="changes-note">{t('Show all changes to stage or unstage hunks.')}</p>}
      {notes && <MovedNotes lines={lines} notes={fileNotes} all={notes} />}
    </>
  ) : (
    <p className="changes-note">{t('This change cannot be shown line by line')}</p>
  )
  return (
    <li className={`changes-file ${shown ? 'open' : ''}${viewed ? ' viewed' : ''}`} ref={row}>
      <div className="changes-file-heading">
        <input type="checkbox" className="changes-viewed" checked={viewed} onChange={toggleViewed}
          title={t(viewed ? 'Remove the viewed mark' : 'Mark as viewed')}
          aria-label={t(viewed ? 'Remove the viewed mark from {file}' : 'Mark {file} as viewed', { file: file.path })} />
        <button className="changes-file-row" aria-expanded={shown} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path} onClick={toggle}>
          <span className="changes-name">{name}</span>
          {dir && <span className="changes-dir">{dir}</span>}
          {(file.untracked || file.created) && <span className="changes-tag">{t('New')}</span>}
          {file.oldPath && !props.operation && <span className="changes-tag">{t('Moved')}</span>}
          {places && <span className="changes-tag">{t(places.count === 1 ? '1 conflict' : '{n} conflicts', { n: places.count })}</span>}
          {fileNotes.length > 0 && <span className="changes-tag notes">{t(fileNotes.length === 1 ? '1 note' : '{n} notes', { n: fileNotes.length })}</span>}
          <span className="changes-nums">
            {props.operation ? t(props.operation) : file.insideOnly ? (
              <span title={t('Changes inside a submodule are committed in its own folder.')}>{t('Changes inside a submodule')}</span>
            ) : file.uncounted ? (
              <span title={t('Too large to count its lines')}>?</span>
            ) : file.binary ? (
              t('Binary')
            ) : (
              <>
                <span className="add">+{file.added}</span> <span className="del">−{file.removed}</span>
              </>
            )}
          </span>
        </button>
        {/* Over the end of a closed row while it is pointed at or has the keys; on a line of its own once open. */}
        <span className="changes-file-actions">
          {action && <button className="mini changes-index-action" aria-label={actionLabel} title={actionLabel}
            disabled={action.pending} onClick={() => void action.run(file)}>{t(action.stage ? 'Stage' : 'Unstage')}</button>}
          {canDiscard && <button type="button" className="mini changes-index-action"
            aria-label={t('Discard changes in {file}', { file: file.path })} disabled={action?.pending}
            onClick={() => void action?.discard?.(file)}>{t('Discard…')}</button>}
          {shown && openPath && onOpenFile && <button className="mini changes-open-file" title={t('Open file')} aria-label={t('Open file')}
            onClick={() => openHere(openPath)}>↗</button>}
          {shown && openPath && onPreviewHtml && /\.html?$/i.test(file.path) &&
            <button className="mini changes-open-file" title={t('Open preview to the side')} aria-label={t('Open preview to the side')}
              onClick={() => onPreviewHtml(openPath)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                <path d="M1 8c2-3 4.4-4.5 7-4.5S13 5 15 8c-2 3-4.4 4.5-7 4.5S3 11 1 8Z" />
                <circle cx="8" cy="8" r="2" />
              </svg>
            </button>}
        </span>
      </div>
      {places && <button type="button" className="mini changes-resolve" aria-label={t('Compare and resolve {file}', { file: file.path })}
        onClick={() => onOpenFile?.(places.path, true, { line: places.line, column: 1 })}>{t('Compare and resolve')}</button>}
      {shown && conflict && <ConflictVersions versions={conflict} />}
      {shown && image && <ImageComparison folder={props.folder} group={props.group} scope={props.scope} comparison={props.comparison} file={file} />}
      {shown && html && (
        <div className="change-view-switch" role="group" aria-label={t('How to show the change')}>
          <button type="button" className="mini" aria-pressed={!asPages} onClick={() => setAsPages(false)}>{t('Diff')}</button>
          <button type="button" className="mini" aria-pressed={asPages} onClick={() => setAsPages(true)}>{t('Preview')}</button>
        </div>
      )}
      {shown && html && asPages && <HtmlComparison folder={props.folder} group={props.group} scope={props.scope} comparison={props.comparison} file={file} />}
      {shown && !image && !(html && asPages) && (file.submodule && recorded === undefined
        ? <SubmoduleFiles folder={props.folder} group={props.group} scope={props.scope} comparison={props.comparison} file={file}>{difference}</SubmoduleFiles>
        : difference)}
    </li>
  )
}

/** Under a line of the diff: its notes, and the box while one is being written on it. */
function LineNotes(props: { line: DiffLine; notes: readonly DiffNote[]; writing: DiffLine | null; left: boolean; onDone: () => void; all: ChangesNotes; folder: string; group: ChangeGroup; file: string }) {
  const { line } = props
  const box = useRef<HTMLSpanElement>(null)
  // The box goes with its buttons: the keys go back to the + of its line.
  const done = () => {
    const file = box.current?.closest('li')
    props.onDone()
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const label = t('Add a note on line {n}', { n: line.newNo! })
      Array.from(file?.querySelectorAll<HTMLButtonElement>('button.diff-note-add') ?? []).find((button) => button.getAttribute('aria-label') === label)?.focus()
    })
  }
  if (line.newNo === undefined) return null
  const here = props.notes.filter((n) => n.line === line.newNo)
  // By its number and words: the diff read again brings the same line anew, and another may take its number.
  const open = props.writing !== null && props.writing.newNo === line.newNo && props.writing.text === line.text
  if (!here.length && !open) return null
  return (
    <span className="diff-notes" ref={box}>
      {here.map((n) => (
        <NoteCard key={n.id} note={n} onResolve={(resolved) => props.all.resolve(n.id, resolved)} onEdit={(body) => props.all.edit(n.id, body)} onRemove={() => props.all.remove([n.id])} />
      ))}
      {open && (
        <NoteEditor
          draftKey={newNoteKey(props.folder, props.group, props.file, line.newNo, line.text)}
          left={props.left || undefined}
          saveLabel={t('Add note')}
          onSave={(body) => {
            props.all.add({ group: props.group, file: props.file, line: line.newNo!, text: line.text, body })
            done()
          }}
          onCancel={done}
        />
      )}
    </span>
  )
}

/** Notes whose line is no longer among the changes shown (the file changed since): under the diff, with their line. */
function MovedNotes(props: { lines: readonly DiffLine[]; notes: readonly DiffNote[]; all: ChangesNotes }) {
  const shown = new Set(props.lines.flatMap((l) => (l.newNo === undefined ? [] : [l.newNo])))
  const moved = props.notes.filter((n) => !shown.has(n.line))
  if (!moved.length) return null
  return (
    <div className="diff-notes moved">
      {moved.map((n) => (
        <NoteCard key={n.id} note={n} showLine onResolve={(resolved) => props.all.resolve(n.id, resolved)} onEdit={(body) => props.all.edit(n.id, body)} onRemove={() => props.all.remove([n.id])} />
      ))}
    </div>
  )
}
