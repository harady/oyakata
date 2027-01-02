// Notes on lines of a folder's changes, for an agent (see diffNotes.ts in @oyakata/core): the box
// to write one on a line of the diff, a note as it shows under its line, and the bar above the
// changes that sends them, together, to a session working in the folder.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { keysForPlatform, canSendDiffNote, STATUS_SHORT_LABEL, vendorById, type DiffLine, type DiffNote, type SessionStatus, type VendorId } from '@oyakata/core'
import { ChipMenu, MenuItem } from './agents'
import { t } from './i18n'
import { keptWords } from './keptWords'
import { useForAWhile } from './forAWhile'

/** A session notes can be sent to. */
export interface NoteTarget {
  id: string
  title: string
  vendor: VendorId
  status: SessionStatus
}

/** What the Changes tab is given to keep notes on a folder's changes. */
export interface ChangesNotes {
  /** The folder's notes, oldest first. */
  notes: readonly DiffNote[]
  targets: readonly NoteTarget[]
  add: (note: Pick<DiffNote, 'group' | 'file' | 'line' | 'text' | 'body'>) => void
  edit: (id: string, body: string) => void
  resolve: (id: string, resolved: boolean) => void
  remove: (ids: readonly string[]) => void
  /** Sends the notes to a session in one message; whether it went. */
  send: (targetId: string, ids: readonly string[]) => Promise<boolean>
  /** The notes as one message, to copy. */
  copy: (ids: readonly string[]) => void
}

/** The box a note is written in. Ctrl+Enter keeps it; Esc leaves it (and never reaches a terminal). */
/**
 * What is being written in a note's box, by a key of its own: the diff drawn anew (its lines side by side or in
 * one column) puts the box under another parent, where it is made again; it starts from this, not empty.
 * Kept over a restart too.
 */
const noteDrafts = keptWords('oyakata.noteDrafts')

/** Whether a note's box with this key is open: one made again stays open. */
export function noteDraftOpen(key: string): boolean {
  return noteDrafts.has(key)
}

/**
 * The box of a new note on a line of a file's changes: of its number and its words, so that other words
 * put there do not take it. One kept by an earlier version has the number alone, and stays that line's.
 */
export function newNoteKey(folder: string, group: string, file: string, line: number, text: string): string {
  const numberOnly = JSON.stringify(['new', folder, group, file, line])
  return noteDrafts.has(numberOnly) ? numberOnly : JSON.stringify(['new', folder, group, file, line, text])
}

/**
 * The line a note being written is on: the one of its number and words, or, when lines came or went above,
 * the only one with its words.
 */
export function lineOfNote(lines: readonly DiffLine[], note: { line: number; text?: string }): DiffLine | undefined {
  const own = lines.find((l) => l.newNo === note.line && (note.text === undefined || l.text === note.text))
  if (own) return own
  const same = lines.filter((l) => l.newNo !== undefined && l.text === note.text)
  return same.length === 1 ? same[0] : undefined
}

/** Keeps the words under their line's new number; not over others kept there, nor with none to keep. */
export function moveNote(folder: string, group: string, file: string, from: { line: number; text: string }, to: number): boolean {
  const old = JSON.stringify(['new', folder, group, file, from.line, from.text])
  const key = newNoteKey(folder, group, file, to, from.text)
  const words = noteDrafts.get(old)
  if (!words?.trim() || noteDrafts.has(key)) return false
  noteDrafts.set(key, words)
  noteDrafts.delete(old)
  return true
}

/** The lines of a file's changes with a new note left unfinished. */
export function unfinishedNoteLines(folder: string, group: string, file: string): { line: number; text?: string }[] {
  const start = JSON.stringify(['new', folder, group, file]).slice(0, -1) + ','
  return noteDrafts.names().flatMap((name) => {
    if (!name.startsWith(start) || !noteDrafts.get(name)?.trim()) return []
    const [line, text] = JSON.parse(name).slice(4) as [number, string?]
    return [{ line, text }]
  })
}

/** `where`: said above the box. `insert`: a button that puts this in, on lines of its own, with the caret at the end of its second one. */
export function NoteEditor(props: { where?: string; insert?: { label: string; text: string }; initial?: string; quote?: string; draftKey?: string; left?: boolean; saveLabel: string; label?: string; placeholder?: string; onChange?: (body: string) => void; onSave: (body: string) => void; onCancel: () => void }) {
  const { draftKey } = props
  // Left from before the app was opened again: nobody has asked for the keyboard to go there now.
  const [left] = useState(() => props.left ?? (draftKey !== undefined && noteDrafts.left(draftKey)))
  const [body, setBody] = useState(() => (draftKey !== undefined ? noteDrafts.get(draftKey) : undefined) ?? props.initial ?? '')
  useEffect(() => {
    if (draftKey !== undefined && !noteDrafts.has(draftKey)) noteDrafts.set(draftKey, body)
  }, [draftKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => {
    if (draftKey !== undefined) noteDrafts.delete(draftKey)
  }
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (left) return
    const el = ref.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const caret = useRef<number>(undefined)
  const write = (value: string) => {
    setBody(value)
    if (draftKey !== undefined) noteDrafts.set(draftKey, value)
    props.onChange?.(value)
  }
  useLayoutEffect(() => {
    const at = caret.current
    caret.current = undefined
    if (at === undefined) return
    ref.current?.focus()
    ref.current?.setSelectionRange(at, at)
  }, [body])
  const insert = (text: string) => {
    const el = ref.current!
    const before = body.slice(0, el.selectionStart)
    const after = body.slice(el.selectionEnd)
    const start = before + (before && !before.endsWith('\n') ? '\n' : '')
    const second = text.indexOf('\n') + 1
    caret.current = start.length + text.indexOf('\n', second)
    write(start + text + (after.startsWith('\n') ? '' : '\n') + after)
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      done()
      props.onCancel()
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      if (body.trim()) {
        done()
        props.onSave(body)
      }
    }
  }
  return (
    <span className="diff-note editing">
      {props.where && <span className="diff-note-line">{props.where}</span>}
      {props.quote && <span className="diff-note-quote">{props.quote}</span>}
      <textarea ref={ref} value={body} rows={props.insert ? Math.min(12, Math.max(3, body.split('\n').length)) : 3} placeholder={props.placeholder ?? t('A note for the agent')} aria-label={props.label ?? t('Note')} onChange={(e) => write(e.target.value)} onKeyDown={keys} />
      <span className="diff-note-actions">
        <button type="button" className="primary" disabled={!body.trim()} title={`${props.saveLabel} (${keysForPlatform('Ctrl+Enter')})`} onClick={() => {
          done()
          props.onSave(body)
        }}>
          {props.saveLabel}
        </button>
        <button type="button" className="mini" onClick={() => {
          done()
          props.onCancel()
        }}>
          {t('Cancel')}
        </button>
        {props.insert && <button type="button" className="mini" onClick={() => insert(props.insert!.text)}>{props.insert.label}</button>}
      </span>
    </span>
  )
}

/**
 * A note as it shows under its line: what it says, whether it was sent; to edit or take away.
 * `gone`: its text is no longer there, so its line is the one it was written on.
 */
export function NoteCard(props: { note: DiffNote; showLine?: boolean; gone?: boolean; onEdit: (body: string) => void; onResolve: (resolved: boolean) => void; onRemove: () => void }) {
  const { note } = props
  const draftKey = 'edit:' + note.id
  const [editing, setEditing] = useState(() => noteDraftOpen(draftKey))
  if (note.resolved) return (
    <details className="diff-note sent">
      <summary>{props.showLine ? t('Resolved note on line {n}', { n: note.line }) : t('Resolved note')}</summary>
      <span className="diff-note-body">{note.body}</span>
      <button type="button" className="mini" onClick={() => props.onResolve(false)}>{t('Reopen note')}</button>
    </details>
  )
  if (editing)
    return (
      <NoteEditor
        initial={note.body}
        quote={note.quote}
        draftKey={draftKey}
        saveLabel={t('Save')}
        onSave={(body) => {
          props.onEdit(body)
          setEditing(false)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  return (
    <span className={`diff-note${note.sentAt ? ' sent' : ''}`}>
      <span className="diff-note-head">
        {props.showLine && <span className="diff-note-line">{t(props.gone ? 'Line {n} (when written)' : 'Line {n}', { n: note.line })}</span>}
        {note.sentAt !== undefined && <span className="diff-note-sent">{t('Sent')}</span>}
        <span className="diff-note-tools">
          <button type="button" className="mini" onClick={() => setEditing(true)}>
            {t('Edit')}
          </button>
          <button type="button" className="mini" onClick={() => props.onResolve(true)}>{t('Resolve note')}</button>
          <button type="button" className="mini" aria-label={t('Delete note')} title={t('Delete note')} onClick={props.onRemove}>
            ×
          </button>
        </span>
      </span>
      {(note.quote ?? (props.showLine && note.text.trim())) && <span className="diff-note-quote">{note.quote ?? note.text.trim()}</span>}
      <span className="diff-note-body">{note.body}</span>
    </span>
  )
}

/**
 * Above the changes, while there are notes: how many are still to send, and the button that sends
 * them in one message to a session working in the folder (its menu lists those sessions, then
 * copying the notes and deleting them).
 */
export function NotesBar(props: { notes: Pick<ChangesNotes, 'notes' | 'targets' | 'send' | 'copy' | 'remove'> }) {
  const { notes, targets } = props.notes
  const open = notes.filter(canSendDiffNote)
  const unsent = open.filter((n) => n.sentAt === undefined)
  const [said, say] = useForAWhile<string>(4000)
  if (!notes.length) return null
  const ids = (unsent.length ? unsent : open).map((n) => n.id)
  return (
    <div className="notes-bar" role="group" aria-label={t('Notes for the agent')}>
      <span className="notes-count" aria-live="polite">
        {said ?? (unsent.length ? t(unsent.length === 1 ? '1 note to send' : '{n} notes to send', { n: unsent.length }) : t(open.length ? 'All notes sent' : 'All notes resolved'))}
      </span>
      <ChipMenu
        className="notes-send"
        below
        returns
        label={t(unsent.length ? 'Send notes' : open.length ? 'Send again' : 'Review notes')}
        title={t('Send notes to')}
      >
        {(close) => (
          <>
            {open.length > 0 && <p className="menu-heading">{t('Send notes to')}</p>}
            {open.length > 0 && targets.length === 0 && <p className="menu-note">{t('No agent works in this folder.')}</p>}
            {open.length > 0 && targets.map((s, i) => (
              <MenuItem
                key={s.id}
                label={s.title}
                detail={`${vendorById(s.vendor).label} · ${t(STATUS_SHORT_LABEL[s.status])}`}
                digit={i + 1}
                onPick={() => {
                  close()
                  void props.notes.send(s.id, ids).then((sent) => say(sent ? t('Sent to {title}', { title: s.title }) : t('Not sent: {title} is not running.', { title: s.title })))
                }}
              />
            ))}
            <div className="menu-sep" role="separator" />
            <MenuItem
              label={t('Copy notes')}
              onPick={() => {
                close()
                props.notes.copy(ids.length ? ids : notes.map((note) => note.id))
                say(t('Copied'))
              }}
            />
            <MenuItem
              label={t('Delete all notes')}
              onPick={() => {
                close()
                props.notes.remove(notes.map((n) => n.id))
              }}
            />
          </>
        )}
      </ChipMenu>
    </div>
  )
}
