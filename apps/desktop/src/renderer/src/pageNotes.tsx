// Notes on parts of a web page in the app's browser, for an agent (see pageNotes.ts in @oyakata/core):
// Annotate on the page's bar lets the user pick a part of the page; each part picked becomes a note
// in the tray under the bar, to say what to change (a drawing on the page becomes one too, see
// pageDrawing.tsx); Send gives them, together and with each part's picture, to a session the user
// chooses (the same menu as notes on a diff), in short unless the page details are asked for in
// that menu. Sent notes go. The notes are kept with the app's state, so they are there after a
// restart, as notes on a diff are.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { newId, pageNotesMessage, STATUS_SHORT_LABEL, vendorById, type ChatAttachment, type PageNote } from '@oyakata/core'
import { cancelPickOnPage, pickOnPage } from './browser'
import { ChipMenu, MenuItem } from './agents'
import type { NoteTarget } from './diffNotes'
import { t } from './i18n'
import { useForAWhile } from './forAWhile'
import { createListeners } from './listeners'

/** What a pane is given to keep notes on its pages and send them (see App.tsx). */
export interface PageNotesActions {
  /** The sessions notes can go to. */
  targets: readonly NoteTarget[]
  /** A page's notes, oldest first. */
  notesOf: (pageId: string) => readonly PageNote[]
  add: (note: PageNote) => void
  edit: (id: string, body: string) => void
  remove: (ids: readonly string[]) => void
  /** Sends a message, with files, to a session; whether it went. */
  send: (targetId: string, text: string, attachments: readonly ChatAttachment[]) => Promise<boolean>
}

// ---- The page being picked on -----------------------------------------------------------------

const picking = new Set<string>()
/** The note whose box takes the keyboard when it shows (the one just picked). */
let fresh: string | null = null
const { subscribe, tell } = createListeners()
let version = 0
const changed = () => {
  version++
  tell()
}

/** Gives the keyboard to a note's box when it shows (a note just made). */
export function focusNoteWhenShown(id: string): void {
  fresh = id
}

/**
 * The pages whose notes go with the page details (each part's size, look and HTML; see
 * pageNotesMessage). Off at first; kept for a page while the app runs.
 */
const withDetails = new Set<string>()

/** Picks a part of the page and makes a note of it, with its picture; again stops the pick. */
export async function togglePagePick(pageId: string, add: (note: PageNote) => void): Promise<void> {
  if (picking.has(pageId)) {
    cancelPickOnPage(pageId)
    return
  }
  picking.add(pageId)
  changed()
  try {
    const got = await pickOnPage(pageId)
    if (!got) return
    const { rect, ...part } = got.picked
    const screenshot = (await window.oyakata.picturePagePart(got.webContentsId, rect).catch(() => null)) ?? undefined
    const note: PageNote = { ...part, id: newId('pn'), pageId, ...(screenshot ? { screenshot } : {}), body: '' }
    fresh = note.id
    add(note)
  } finally {
    picking.delete(pageId)
    changed()
  }
}

// ---- On the page's bar ------------------------------------------------------------------------

/** The page bar's Annotate: picks a part of the page (on while picking; Esc or again stops it). */
export function AnnotateButton(props: { pageId: string; notes: PageNotesActions }) {
  useSyncExternalStore(subscribe, () => version)
  const on = picking.has(props.pageId)
  return (
    <button
      className={`mini annotate${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={t('Annotate')}
      aria-keyshortcuts="Control+Shift+S Meta+Shift+S"
      title={on ? t('Click a part of the page to note it for an agent (Esc stops)') : t('Annotate: pick a part of the page to send to an agent')}
      onClick={() => void togglePagePick(props.pageId, props.notes.add)}
    >
      <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
        <path d="M2 1.5l8 4-3.4 1.1L5 10z" fill="none" stroke="currentColor" strokeLinejoin="round" />
        <path d="M7.2 7.3l3 3" stroke="currentColor" strokeLinecap="round" />
      </svg>
    </button>
  )
}

// ---- The tray under the bar -------------------------------------------------------------------

/** The notes on a page, under its bar, while there are any: each to write on, then Send. */
export function PageNotesTray(props: { pageId: string; notes: PageNotesActions }) {
  useSyncExternalStore(subscribe, () => version)
  const actions = props.notes
  const notes = actions.notesOf(props.pageId)
  const [said, say] = useForAWhile<string>(4000)
  if (!notes.length) return null
  const details = withDetails.has(props.pageId)
  const message = (of: readonly PageNote[]) => pageNotesMessage(of, { details: withDetails.has(props.pageId) })
  const send = async (target: NoteTarget) => {
    const now = actions.notesOf(props.pageId)
    const attachments = now.flatMap((n): ChatAttachment[] => (n.screenshot ? [{ path: n.screenshot, image: true }] : []))
    const sent = await actions.send(target.id, message(now), attachments)
    if (sent) actions.remove(now.map((n) => n.id))
    say(sent ? t('Sent to {title}', { title: target.title }) : t('Not sent: {title} is not running.', { title: target.title }))
  }
  return (
    <div className="page-notes" role="group" aria-label={t('Notes on the page')}>
      <ul className="page-note-list">
        {notes.map((n) => (
          <PageNoteCard key={n.id} note={n} onEdit={(body) => actions.edit(n.id, body)} onRemove={() => actions.remove([n.id])} />
        ))}
      </ul>
      <div className="notes-bar">
        <span className="notes-count" aria-live="polite">
          {said ?? t(notes.length === 1 ? '1 note to send' : '{n} notes to send', { n: notes.length })}
        </span>
        <ChipMenu className="notes-send" below label={t('Send notes')} title={t('Send notes to')}>
          {(close) => (
            <>
              <p className="menu-heading">{t('Send notes to')}</p>
              {actions.targets.length === 0 && <p className="menu-note">{t('No agent session to send to.')}</p>}
              {actions.targets.map((s, i) => (
                <MenuItem
                  key={s.id}
                  label={s.title}
                  detail={`${vendorById(s.vendor).label} · ${t(STATUS_SHORT_LABEL[s.status])}`}
                  digit={i + 1}
                  onPick={() => {
                    close()
                    void send(s)
                  }}
                />
              ))}
              <div className="menu-sep" role="separator" />
              <MenuItem
                label={t('Copy notes')}
                onPick={() => {
                  close()
                  window.oyakata.copyText(message(actions.notesOf(props.pageId)))
                  say(t('Copied'))
                }}
              />
              <MenuItem
                label={t('Delete all notes')}
                onPick={() => {
                  close()
                  actions.remove(notes.map((n) => n.id))
                }}
              />
              <div className="menu-sep" role="separator" />
              {/* Stays open, as a switch does, so the choice is seen before sending. */}
              <MenuItem
                label={t('Include page details')}
                detail={t('Size, styles and HTML of each part')}
                toggle
                checked={details}
                onPick={() => {
                  if (details) withDetails.delete(props.pageId)
                  else withDetails.add(props.pageId)
                  changed()
                }}
              />
            </>
          )}
        </ChipMenu>
      </div>
    </div>
  )
}

/** A note: the part (its picture, its name and size, where it is in the code), and what to do with it. */
function PageNoteCard(props: { note: PageNote; onEdit: (body: string) => void; onRemove: () => void }) {
  const { note } = props
  const [picture, setPicture] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!note.screenshot) return
    let live = true
    void window.oyakata.imagePreview(note.screenshot).then((url) => live && setPicture(url))
    return () => {
      live = false
    }
  }, [note.screenshot])
  useEffect(() => {
    if (fresh !== note.id) return
    fresh = null
    box.current?.focus()
  }, [note.id])
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Kept from the app's shortcuts and any terminal; Esc leaves the box.
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.currentTarget.blur()
    }
  }
  return (
    <li className="page-note">
      {picture ? <img className="page-note-picture" src={picture} alt="" /> : <span className="page-note-picture none" aria-hidden="true" />}
      <div className="page-note-main">
        <div className="page-note-head">
          {note.drawing ? (
            <span className="page-note-label">{t('Drawing on the page')}</span>
          ) : (
            <>
              <span className="page-note-label" title={note.selector}>
                {note.label}
              </span>
              <span className="page-note-size">
                {Math.round(note.width)}×{Math.round(note.height)}
              </span>
              {note.source && <span className="page-note-source">{note.source}</span>}
            </>
          )}
          <button type="button" className="mini page-note-x" aria-label={t('Delete note')} title={t('Delete note')} onClick={props.onRemove}>
            ×
          </button>
        </div>
        <textarea ref={box} rows={2} value={note.body} placeholder={t('What to change here')} aria-label={t('Note')} onChange={(e) => props.onEdit(e.target.value)} onKeyDown={keys} />
      </div>
    </li>
  )
}
