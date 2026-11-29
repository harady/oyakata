// What a session's branch has changed: a "+N −M" chip in its pane's header, and a frame at the
// pane's right with the files in two groups (not committed yet, committed on the branch) whose
// diffs open in place. The list and the diffs are one piece (ChangesView), so it can be shown
// elsewhere too; the frame only holds it.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { changeTotals, type BranchChanges, type BranchFile, type ChangeGroup, type RecordedPatch } from '@oyakata/core'
import { DiffView } from './chat'
import { t } from './i18n'

// ---- The changes of each folder, shared by its chip and its frame --------------------------

const NONE: BranchChanges = { uncommitted: [], committed: [], base: null }
const found = new Map<string, BranchChanges>()
const listeners = new Set<() => void>()
const looking = new Set<string>()
/** Asked again while a look was under way: looked at once more when it ends, so nothing is missed. */
const askedAgain = new Set<string>()
const lookedAt = new Map<string, number>()
/** The window coming back looks again at most this often (it can come back many times a minute). */
const BACK_GAP_MS = 5000

/**
 * Looks again at a folder's changes, one look at a time per folder. `unlessWithin` skips it when
 * the folder was looked at that recently.
 */
export function refreshChanges(folder: string, unlessWithin = 0): void {
  if (unlessWithin && Date.now() - (lookedAt.get(folder) ?? 0) < unlessWithin) return
  if (looking.has(folder)) {
    askedAgain.add(folder)
    return
  }
  looking.add(folder)
  lookedAt.set(folder, Date.now())
  const done = () => {
    looking.delete(folder)
    if (askedAgain.delete(folder)) refreshChanges(folder)
  }
  void window.oyakata.branchChanges(folder).then((changes) => {
    found.set(folder, changes)
    for (const l of listeners) l()
    done()
  }, done)
}

function useChanges(folder: string): BranchChanges {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => found.get(folder) ?? NONE,
  )
}

/** Looks again when the window comes back, and when `trigger` changes (an agent's turn started or ended). */
function useLookAgain(folder: string, trigger: unknown): void {
  useEffect(() => {
    refreshChanges(folder)
  }, [folder, trigger])
  useEffect(() => {
    const onBack = () => !document.hidden && refreshChanges(folder, BACK_GAP_MS)
    window.addEventListener('focus', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => {
      window.removeEventListener('focus', onBack)
      document.removeEventListener('visibilitychange', onBack)
    }
  }, [folder])
}

// ---- Which sessions have their changes shown -------------------------------------------------

const open = new Set<string>()
const openListeners = new Set<() => void>()

/** Shows or hides a session's changes. */
export function toggleChanges(sessionId: string): void {
  if (open.has(sessionId)) open.delete(sessionId)
  else open.add(sessionId)
  for (const l of openListeners) l()
}

export function useChangesOpen(sessionId: string): boolean {
  return useSyncExternalStore(
    (l) => {
      openListeners.add(l)
      return () => openListeners.delete(l)
    },
    () => open.has(sessionId),
  )
}

// ---- The pieces --------------------------------------------------------------------------------

/** The lines the branch has changed, in the pane's header; none when nothing changed. Opens the changes. */
export function ChangesChip(props: { sessionId: string; folder: string; trigger: unknown }) {
  const changes = useChanges(props.folder)
  const shown = useChangesOpen(props.sessionId)
  useLookAgain(props.folder, props.trigger)
  const totals = changeTotals(changes)
  if (!totals.files) return null
  const label = t('{files} files changed: {added} lines added, {removed} removed', { files: totals.files, added: totals.added, removed: totals.removed })
  return (
    <button className="mini changes-chip" aria-pressed={shown} aria-label={label} title={`${label} (Ctrl+Shift+D)`} onClick={() => toggleChanges(props.sessionId)}>
      <span className="add">+{totals.added}</span> <span className="del">−{totals.removed}</span>
    </button>
  )
}

/** The frame at a pane's right that holds a session's changes. */
export function ChangesFrame(props: { sessionId: string; folder: string; trigger: unknown }) {
  return (
    <aside className="changes-frame" aria-label={t('Changes')}>
      <header className="changes-head">
        <span>{t('Changes')}</span>
        <button className="mini" aria-label={t('Close')} title={t('Close (Ctrl+Shift+D)')} onClick={() => toggleChanges(props.sessionId)}>
          ×
        </button>
      </header>
      <ChangesView folder={props.folder} trigger={props.trigger} />
    </aside>
  )
}

/** A folder's changes in two groups, each file opening its diff in place. */
export function ChangesView(props: { folder: string; trigger: unknown }) {
  const changes = useChanges(props.folder)
  useLookAgain(props.folder, props.trigger)
  const empty = !changes.uncommitted.length && !changes.committed.length
  return (
    <div className="changes-view">
      {empty && <p className="changes-none">{t('No changes')}</p>}
      <ChangeGroupList folder={props.folder} group="uncommitted" title={t('Not committed')} files={changes.uncommitted} more={changes.more} />
      <ChangeGroupList
        folder={props.folder}
        group="committed"
        title={changes.base ? t('Committed on this branch (since {base})', { base: changes.base }) : t('Committed on this branch')}
        files={changes.committed}
      />
      {/* No remote's default branch nor a local main to count from, or a shallow clone without it. */}
      {!changes.base && <p className="changes-note">{t('What the branch committed cannot be told: no base branch to compare with was found')}</p>}
    </div>
  )
}

function ChangeGroupList(props: { folder: string; group: ChangeGroup; title: string; files: readonly BranchFile[]; more?: boolean }) {
  if (!props.files.length) return null
  return (
    <section className="changes-group" aria-label={props.title}>
      <h3>
        {props.title} <span className="changes-count">{props.more ? `${props.files.length}+` : props.files.length}</span>
      </h3>
      <ul>
        {props.files.map((f) => (
          <ChangedFileRow key={`${f.oldPath ?? ''}>${f.path}`} folder={props.folder} group={props.group} file={f} />
        ))}
      </ul>
    </section>
  )
}

function ChangedFileRow(props: { folder: string; group: ChangeGroup; file: BranchFile }) {
  const { file } = props
  const [shown, setShown] = useState(false)
  const [diff, setDiff] = useState<RecordedPatch | null | undefined>(undefined)
  // Read again when the file's counts change (the agent edited it again).
  const counts = `${file.added}/${file.removed}`
  useEffect(() => {
    if (!shown) return
    let live = true
    setDiff(undefined)
    void window.oyakata.changeDiff(props.folder, props.group, file.path, file.oldPath).then((d) => live && setDiff(d))
    return () => {
      live = false
    }
  }, [shown, props.folder, props.group, file.path, file.oldPath, counts])
  const name = file.path.split('/').pop() || file.path
  const dir = file.path.slice(0, file.path.length - name.length)
  return (
    <li className={`changes-file ${shown ? 'open' : ''}`}>
      <button className="changes-file-row" aria-expanded={shown} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path} onClick={() => setShown((s) => !s)}>
        <span className="changes-name">{name}</span>
        {dir && <span className="changes-dir">{dir}</span>}
        {file.untracked && <span className="changes-tag">{t('New')}</span>}
        {file.oldPath && <span className="changes-tag">{t('Moved')}</span>}
        <span className="changes-nums">
          {file.uncounted ? (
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
      {shown && (diff === undefined ? <p className="changes-note">{t('Loading…')}</p> : diff ? <DiffView lines={diff.lines} /> : <p className="changes-note">{t('This change cannot be shown line by line')}</p>)}
    </li>
  )
}
