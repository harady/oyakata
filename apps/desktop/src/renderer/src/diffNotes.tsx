// Notes on lines of a folder's changes, for an agent (see diffNotes.ts in @oyakata/core): the box
// to write one on a line of the diff, a note as it shows under its line, and the bar above the
// changes that sends them, together, to a session working in the folder.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { canSendDiffNote, STATUS_SHORT_LABEL, vendorById, type DiffNote, type SessionStatus, type VendorId } from '@oyakata/core'
import { ChipMenu, MenuItem } from './agents'
import { t } from './i18n'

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
export function NoteEditor(props: { initial?: string; saveLabel: string; onSave: (body: string) => void; onCancel: () => void }) {
  const [body, setBody] = useState(props.initial ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      props.onCancel()
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      if (body.trim()) props.onSave(body)
    }
  }
  return (
    <span className="diff-note editing">
      <textarea ref={ref} value={body} rows={3} placeholder={t('A note for the agent')} aria-label={t('Note')} onChange={(e) => setBody(e.target.value)} onKeyDown={keys} />
      <span className="diff-note-actions">
        <button type="button" className="primary" disabled={!body.trim()} title={`${props.saveLabel} (Ctrl+Enter)`} onClick={() => props.onSave(body)}>
          {props.saveLabel}
        </button>
        <button type="button" className="mini" onClick={props.onCancel}>
          {t('Cancel')}
        </button>
      </span>
    </span>
  )
}

/** A note as it shows under its line: what it says, whether it was sent; to edit or take away. */
export function NoteCard(props: { note: DiffNote; showLine?: boolean; onEdit: (body: string) => void; onResolve: (resolved: boolean) => void; onRemove: () => void }) {
  const { note } = props
  const [editing, setEditing] = useState(false)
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
        {props.showLine && <span className="diff-note-line">{t('Line {n}', { n: note.line })}</span>}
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
      {props.showLine && note.text.trim() && <span className="diff-note-quote">{note.text.trim()}</span>}
      <span className="diff-note-body">{note.body}</span>
    </span>
  )
}

/**
 * Above the changes, while there are notes: how many are still to send, and the button that sends
 * them in one message to a session working in the folder (its menu lists those sessions, then
 * copying the notes and deleting them).
 */
export function NotesBar(props: { notes: ChangesNotes }) {
  const { notes, targets } = props.notes
  const open = notes.filter(canSendDiffNote)
  const unsent = open.filter((n) => n.sentAt === undefined)
  const [said, setSaid] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const say = (text: string) => {
    setSaid(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(null), 4000)
  }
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
