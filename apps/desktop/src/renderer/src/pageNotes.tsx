// Notes on parts of a web page in the app's browser, for an agent (see pageNotes.ts in @oyakata/core):
// Annotate on the page's bar lets the user pick a part of the page; each part picked becomes a note
// in the tray under the bar, to say what to change; Send gives them, together and with each part's
// picture, to a session the user chooses (the same menu as notes on a diff). Sent notes go. They
// live as long as the window: a note is a moment's work, its picture a file kept for a week.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { newId, pageNotesMessage, STATUS_SHORT_LABEL, vendorById, type ChatAttachment, type PageNote } from '@oyakata/core'
import { cancelPickOnPage, pickOnPage } from './browser'
import { ChipMenu, MenuItem } from './agents'
import type { NoteTarget } from './diffNotes'
import { t } from './i18n'

// ---- The notes of each page, and the page being picked on -----------------------------------

const notesByPage = new Map<string, PageNote[]>()
const picking = new Set<string>()
/** The note whose box takes the keyboard when it shows (the one just picked). */
let fresh: string | null = null
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const NONE: PageNote[] = []

function useStore<T>(read: () => T): T {
  useSyncExternalStore(subscribe, () => version)
  return read()
}

function setNotes(pageId: string, notes: PageNote[]): void {
  if (notes.length) notesByPage.set(pageId, notes)
  else notesByPage.delete(pageId)
  changed()
}

/** A page's tab closed: its notes go with it. */
export function forgetPageNotes(openPageIds: ReadonlySet<string>): void {
  let gone = false
  for (const id of [...notesByPage.keys()]) {
    if (!openPageIds.has(id)) {
      notesByPage.delete(id)
      gone = true
    }
  }
  if (gone) changed()
}

/** Picks a part of the page and makes a note of it, with its picture; again stops the pick. */
async function togglePick(pageId: string): Promise<void> {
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
    const note: PageNote = { ...part, id: newId('pn'), ...(screenshot ? { screenshot } : {}), body: '' }
    fresh = note.id
    setNotes(pageId, [...(notesByPage.get(pageId) ?? []), note])
  } finally {
    picking.delete(pageId)
    changed()
  }
}

// ---- On the page's bar ------------------------------------------------------------------------

/** The page bar's Annotate: picks a part of the page (on while picking; Esc or again stops it). */
export function AnnotateButton(props: { pageId: string; disabled?: boolean }) {
  const on = useStore(() => picking.has(props.pageId))
  return (
    <button
      className={`mini annotate${on ? ' on' : ''}`}
      disabled={props.disabled}
      aria-pressed={on}
      aria-label={t('Annotate')}
      title={on ? t('Click a part of the page to note it for an agent (Esc stops)') : t('Annotate: pick a part of the page to send to an agent')}
      onClick={() => void togglePick(props.pageId)}
    >
      <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
        <path d="M2 1.5l8 4-3.4 1.1L5 10z" fill="none" stroke="currentColor" strokeLinejoin="round" />
        <path d="M7.2 7.3l3 3" stroke="currentColor" strokeLinecap="round" />
      </svg>
    </button>
  )
}

// ---- The tray under the bar -------------------------------------------------------------------

/** What the tray needs to send notes: the sessions they can go to, and how a message goes. */
export interface PageNotesSend {
  targets: readonly NoteTarget[]
  send: (targetId: string, text: string, attachments: readonly ChatAttachment[]) => Promise<boolean>
}

/** The notes on a page, under its bar, while there are any: each to write on, then Send. */
export function PageNotesTray(props: { pageId: string; sending: PageNotesSend }) {
  const notes = useStore(() => notesByPage.get(props.pageId) ?? NONE)
  const [said, setSaid] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!notes.length) return null
  const say = (text: string) => {
    setSaid(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(null), 4000)
  }
  const edit = (id: string, body: string) =>
    setNotes(
      props.pageId,
      (notesByPage.get(props.pageId) ?? []).map((n) => (n.id === id ? { ...n, body } : n)),
    )
  const remove = (ids: readonly string[]) =>
    setNotes(
      props.pageId,
      (notesByPage.get(props.pageId) ?? []).filter((n) => !ids.includes(n.id)),
    )
  const send = async (target: NoteTarget) => {
    const now = notesByPage.get(props.pageId) ?? []
    const attachments = now.flatMap((n): ChatAttachment[] => (n.screenshot ? [{ path: n.screenshot, image: true }] : []))
    const sent = await props.sending.send(target.id, pageNotesMessage(now), attachments)
    if (sent) remove(now.map((n) => n.id))
    say(sent ? t('Sent to {title}', { title: target.title }) : t('Not sent: {title} is not running.', { title: target.title }))
  }
  return (
    <div className="page-notes" role="group" aria-label={t('Notes on the page')}>
      <ul className="page-note-list">
        {notes.map((n) => (
          <PageNoteCard key={n.id} note={n} onEdit={(body) => edit(n.id, body)} onRemove={() => remove([n.id])} />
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
              {props.sending.targets.length === 0 && <p className="menu-note">{t('No agent session to send to.')}</p>}
              {props.sending.targets.map((s, i) => (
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
                  window.oyakata.copyText(pageNotesMessage(notesByPage.get(props.pageId) ?? []))
                  say(t('Copied'))
                }}
              />
              <MenuItem
                label={t('Delete all notes')}
                onPick={() => {
                  close()
                  remove(notes.map((n) => n.id))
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
          <span className="page-note-label" title={note.selector}>
            {note.label}
          </span>
          <span className="page-note-size">
            {Math.round(note.width)}×{Math.round(note.height)}
          </span>
          {note.source && <span className="page-note-source">{note.source}</span>}
          <button type="button" className="mini page-note-x" aria-label={t('Delete note')} title={t('Delete note')} onClick={props.onRemove}>
            ×
          </button>
        </div>
        <textarea ref={box} rows={2} value={note.body} placeholder={t('What to change here')} aria-label={t('Note')} onChange={(e) => props.onEdit(e.target.value)} onKeyDown={keys} />
      </div>
    </li>
  )
}
