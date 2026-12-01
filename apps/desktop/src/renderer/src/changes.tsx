// What a session's folder has changed: a "+N −M" chip in its pane's header, and the files in two
// groups (not committed yet, committed on the branch) whose diffs open in place (ChangesView),
// shown in the right sidebar (rightSidebar.tsx). A line of a diff takes a note for an agent
// (diffNotes.tsx); the notes are sent together from the bar above the changes.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { changeTotals, type BranchChanges, type BranchFile, type ChangeGroup, type DiffLine, type DiffNote, type RecordedPatch } from '@oyakata/core'
import type { ImageChange } from '../../shared/api'
import { DiffView } from './chat'
import { NoteCard, NoteEditor, NotesBar, type ChangesNotes } from './diffNotes'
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

// ---- The pieces --------------------------------------------------------------------------------

/**
 * The lines the folder has changed, in the pane's header; none when nothing changed. Shows the
 * changes in the right sidebar, or hides them when they were shown (`shown`, as it was before
 * the press: pressing it also makes its pane the one in use, which the sidebar follows).
 */
export function ChangesChip(props: { folder: string; trigger: unknown; shown: boolean; onClick: (wasShown: boolean) => void }) {
  const changes = useChanges(props.folder)
  useLookAgain(props.folder, props.trigger)
  const wasShown = useRef<boolean | null>(null)
  const totals = changeTotals(changes)
  if (!totals.files) return null
  const label = t('{files} files changed: {added} lines added, {removed} removed', { files: totals.files, added: totals.added, removed: totals.removed })
  return (
    <button
      className="mini changes-chip"
      aria-pressed={props.shown}
      aria-label={label}
      title={`${label} (Ctrl+Shift+D)`}
      onMouseDown={() => (wasShown.current = props.shown)}
      onClick={() => {
        props.onClick(wasShown.current ?? props.shown)
        wasShown.current = null
      }}
    >
      <span className="add">+{totals.added}</span> <span className="del">−{totals.removed}</span>
    </button>
  )
}

/** A folder's changes in two groups, each file opening its diff in place. */
export function ChangesView(props: { folder: string; trigger: unknown; notes?: ChangesNotes }) {
  const changes = useChanges(props.folder)
  useLookAgain(props.folder, props.trigger)
  const empty = !changes.uncommitted.length && !changes.committed.length
  return (
    <div className="changes-view">
      {props.notes && <NotesBar notes={props.notes} />}
      {empty && <p className="changes-none">{t('No changes')}</p>}
      <ChangeGroupList folder={props.folder} group="uncommitted" title={t('Not committed')} files={changes.uncommitted} more={changes.more} notes={props.notes} />
      <ChangeGroupList
        folder={props.folder}
        group="committed"
        title={changes.base ? t('Committed on this branch (since {base})', { base: changes.base }) : t('Committed on this branch')}
        files={changes.committed}
        notes={props.notes}
      />
      {/* No remote's default branch nor a local main to count from, or a shallow clone without it. */}
      {!changes.base && <p className="changes-note">{t('What the branch committed cannot be told: no base branch to compare with was found')}</p>}
    </div>
  )
}

function ChangeGroupList(props: { folder: string; group: ChangeGroup; title: string; files: readonly BranchFile[]; more?: boolean; notes?: ChangesNotes }) {
  if (!props.files.length) return null
  return (
    <section className="changes-group" aria-label={props.title}>
      <h3>
        {props.title} <span className="changes-count">{props.more ? `${props.files.length}+` : props.files.length}</span>
      </h3>
      <ul>
        {props.files.map((f) => (
          <ChangedFileRow key={JSON.stringify([props.folder, f.oldPath, f.path])} folder={props.folder} group={props.group} file={f} notes={props.notes} />
        ))}
      </ul>
    </section>
  )
}

function ImageComparison({ folder, group, file }: { folder: string; group: ChangeGroup; file: BranchFile }) {
  const [pair, setPair] = useState<ImageChange | null>()
  useEffect(() => {
    let live = true
    void window.oyakata.changeImages(folder, group, file.path, file.oldPath).then(
      (value) => { if (live) setPair(value) },
      () => { if (live) setPair(null) },
    )
    return () => { live = false }
  }, [folder, group, file])
  if (!pair) return <p className="changes-note">{pair === undefined ? t('Loading…') : t('Image preview unavailable')}</p>
  return <div className="change-images">{(['before', 'after'] as const).map((side) => {
    const url = pair[side]
    const label = side === 'before' ? t('Before') : t('After')
    return url && <figure key={side}><figcaption>{label}</figcaption>
      {url === 'unavailable' ? <span>{t('Image preview unavailable')}</span> : <img src={url} alt={label} />}
    </figure>
  })}</div>
}

function ChangedFileRow(props: { folder: string; group: ChangeGroup; file: BranchFile; notes?: ChangesNotes }) {
  const { file, notes } = props
  const image = /\.(png|jpe?g)$/i.test(file.path) && Boolean(file.binary || file.uncounted)
  const [shown, setShown] = useState(false)
  // The line a note is being written on, if any.
  const [writing, setWriting] = useState<DiffLine | null>(null)
  const fileNotes = notes ? notes.notes.filter((n) => n.group === props.group && n.file === file.path) : []
  const [diff, setDiff] = useState<RecordedPatch | null | undefined>(undefined)
  // Read again when the file's counts change (the agent edited it again).
  const counts = `${file.added}/${file.removed}`
  useEffect(() => {
    if (!shown || image) return
    let live = true
    setDiff(undefined)
    void window.oyakata.changeDiff(props.folder, props.group, file.path, file.oldPath).then((d) => live && setDiff(d))
    return () => {
      live = false
    }
  }, [shown, props.folder, props.group, file.path, file.oldPath, counts, image])
  const name = file.path.split('/').pop() || file.path
  const dir = file.path.slice(0, file.path.length - name.length)
  return (
    <li className={`changes-file ${shown ? 'open' : ''}`}>
      <button className="changes-file-row" aria-expanded={shown} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path} onClick={() => setShown((s) => !s)}>
        <span className="changes-name">{name}</span>
        {dir && <span className="changes-dir">{dir}</span>}
        {file.untracked && <span className="changes-tag">{t('New')}</span>}
        {file.oldPath && <span className="changes-tag">{t('Moved')}</span>}
        {fileNotes.length > 0 && <span className="changes-tag notes">{t(fileNotes.length === 1 ? '1 note' : '{n} notes', { n: fileNotes.length })}</span>}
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
      {shown && image && <ImageComparison folder={props.folder} group={props.group} file={file} />}
      {shown && !image &&
        (diff === undefined ? (
          <p className="changes-note">{t('Loading…')}</p>
        ) : diff ? (
          <>
            <DiffView
              lines={diff.lines}
              notes={
                notes && {
                  onAdd: (line) => setWriting(line),
                  under: (line) => <LineNotes line={line} notes={fileNotes} writing={writing} onDone={() => setWriting(null)} all={notes} group={props.group} file={file.path} />,
                }
              }
            />
            {notes && <MovedNotes lines={diff.lines} notes={fileNotes} all={notes} />}
          </>
        ) : (
          <p className="changes-note">{t('This change cannot be shown line by line')}</p>
        ))}
    </li>
  )
}

/** Under a line of the diff: its notes, and the box while one is being written on it. */
function LineNotes(props: { line: DiffLine; notes: readonly DiffNote[]; writing: DiffLine | null; onDone: () => void; all: ChangesNotes; group: ChangeGroup; file: string }) {
  const { line } = props
  if (line.newNo === undefined) return null
  const here = props.notes.filter((n) => n.line === line.newNo)
  // By its number: the diff read again brings the same line anew.
  const open = props.writing !== null && props.writing.newNo === line.newNo
  if (!here.length && !open) return null
  return (
    <span className="diff-notes">
      {here.map((n) => (
        <NoteCard key={n.id} note={n} onEdit={(body) => props.all.edit(n.id, body)} onRemove={() => props.all.remove([n.id])} />
      ))}
      {open && (
        <NoteEditor
          saveLabel={t('Add note')}
          onSave={(body) => {
            props.all.add({ group: props.group, file: props.file, line: line.newNo!, text: line.text, body })
            props.onDone()
          }}
          onCancel={props.onDone}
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
        <NoteCard key={n.id} note={n} showLine onEdit={(body) => props.all.edit(n.id, body)} onRemove={() => props.all.remove([n.id])} />
      ))}
    </div>
  )
}
