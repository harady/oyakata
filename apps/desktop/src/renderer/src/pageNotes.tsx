// Notes on parts of a web page in the app's browser, for an agent (see pageNotes.ts in @oyakata/core):
// Annotate on the page's bar lets the user pick a part of the page; each part picked becomes a note
// in the tray under the bar, to say what to change (a drawing on the page becomes one too, see
// pageDrawing.tsx); Send gives them, together and with each part's picture, to a session the user
// chooses (the same menu as notes on a diff), in short unless the page details are asked for in
// that menu. Sent notes go. The notes are kept with the app's state, so they are there after a
// restart, as notes on a diff are. Adjust on a note tries the part's text size, weight and colour,
// background and padding on the page (see pageAdjust.ts); what was tried goes with the note, and the
// page is put back as it was when the note is sent or deleted.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { newId, pageNotesMessage, STATUS_SHORT_LABEL, vendorById, type ChatAttachment, type PageNote } from '@oyakata/core'
import { cancelPickOnPage, onPageDocumentChange, pickOnPage, runInPage } from './browser'
import { ADJUST_WEIGHTS, adjustChanges, adjustScript, adjustValuesOf, hexOfColor, isClearColor, type AdjustName, type AdjustValues } from './pageAdjust'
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

// ---- Trying a part's look ---------------------------------------------------------------------

/** What is tried on a note's part: the panel, the looks as first read, the looks now. */
interface AdjustState {
  pageId: string
  open: boolean
  /** None while it is being read, or when the part is not found again. */
  base: AdjustValues | null
  now: AdjustValues | null
  /** The part could not be found on the page again (it was drawn anew, or there are several alike). */
  problem: 'missing' | 'busy' | null
}
const adjusts = new Map<string, AdjustState>()

// A page that loads another document is as the page made it: nothing tried on it is left.
onPageDocumentChange((pageId) => {
  let any = false
  for (const [id, a] of adjusts) {
    if (a.pageId !== pageId) continue
    adjusts.delete(id)
    any = true
  }
  if (any) changed()
})

const runAdjust = (note: PageNote, op: 'read' | 'set' | 'reset', name = '', value = '') =>
  runInPage(note.pageId, adjustScript(op, note.id, note.url, note.selector, note.label, name, value))

// What is done to one note's part goes one after the other: an answer that is late must not put
// back (or hold) what a later input has changed since.
const inOrder = new Map<string, Promise<void>>()
function queued(noteId: string, step: () => Promise<void>): Promise<void> {
  const next = (inOrder.get(noteId) ?? Promise.resolve()).then(step, step)
  inOrder.set(noteId, next)
  void next.finally(() => inOrder.get(noteId) === next && inOrder.delete(noteId))
  return next
}

async function toggleAdjust(note: PageNote): Promise<void> {
  const was = adjusts.get(note.id)
  // Closed and opened again, it is read afresh only when the part was not found: nothing was put on it.
  if (was && !(was.problem !== null && !was.open)) {
    adjusts.set(note.id, { ...was, open: !was.open })
    changed()
    return
  }
  adjusts.set(note.id, { pageId: note.pageId, open: true, base: null, now: null, problem: null })
  changed()
  const reply = adjustValuesOf(await runAdjust(note, 'read'))
  if (!adjusts.has(note.id)) return
  const read = reply === 'busy' ? null : reply
  adjusts.set(note.id, { pageId: note.pageId, open: true, base: read, now: read, problem: reply === 'busy' ? 'busy' : read ? null : 'missing' })
  changed()
}

function setLook(note: PageNote, name: AdjustName, value: string): Promise<void> {
  return queued(note.id, () => setLookNow(note, name, value))
}

async function setLookNow(note: PageNote, name: AdjustName, value: string): Promise<void> {
  const was = adjusts.get(note.id)
  if (!was?.base) return
  const got = adjustValuesOf(await runAdjust(note, 'set', name, value))
  if (!adjusts.has(note.id)) return
  if (got && got !== 'busy' && adjustChanges(was.base, got).length === 0) {
    // Back to every look it had: the part is let go as it was, for another note to adjust.
    await runAdjust(note, 'reset')
    if (!adjusts.has(note.id)) return
    adjusts.set(note.id, { ...was, now: was.base, problem: null })
    changed()
    return
  }
  adjusts.set(note.id, got && got !== 'busy' ? { ...was, now: got, problem: null } : { ...was, problem: got === 'busy' ? 'busy' : 'missing' })
  changed()
}

function resetLooks(note: PageNote): Promise<void> {
  return queued(note.id, () => resetLooksNow(note))
}

async function resetLooksNow(note: PageNote): Promise<void> {
  const was = adjusts.get(note.id)
  if (!was) return
  await runAdjust(note, 'reset')
  const again = adjusts.get(note.id)
  if (!again) return
  adjusts.set(note.id, { ...again, now: again.base, problem: again.base ? null : 'missing' })
  changed()
}

/** Puts the page back as it was before the notes' parts were tried on, and forgets what was tried. */
function forgetLooks(notes: readonly PageNote[]): void {
  for (const n of notes) {
    if (!adjusts.delete(n.id)) continue
    void queued(n.id, async () => void (await runAdjust(n, 'reset')))
  }
  changed()
}

/** The looks tried on each part, as the message tells them. */
function triedLooks(notes: readonly PageNote[]): Record<string, ReturnType<typeof adjustChanges>> {
  const out: Record<string, ReturnType<typeof adjustChanges>> = {}
  for (const n of notes) {
    const a = adjusts.get(n.id)
    const list = a?.base && a.now ? adjustChanges(a.base, a.now) : []
    if (list.length) out[n.id] = list
  }
  return out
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
  const message = (of: readonly PageNote[]) => pageNotesMessage(of, { details: withDetails.has(props.pageId), changes: triedLooks(of) })
  // A note that goes takes what was tried on its part with it: the page is as it was.
  const remove = (ids: readonly string[]) => {
    forgetLooks(notes.filter((n) => ids.includes(n.id)))
    actions.remove(ids)
  }
  const send = async (target: NoteTarget) => {
    const now = actions.notesOf(props.pageId)
    const attachments = now.flatMap((n): ChatAttachment[] => (n.screenshot ? [{ path: n.screenshot, image: true }] : []))
    const sent = await actions.send(target.id, message(now), attachments)
    if (sent) remove(now.map((n) => n.id))
    say(sent ? t('Sent to {title}', { title: target.title }) : t('Not sent: {title} is not running.', { title: target.title }))
  }
  return (
    <div className="page-notes" role="group" aria-label={t('Notes on the page')}>
      <ul className="page-note-list">
        {notes.map((n) => (
          <PageNoteCard key={n.id} note={n} onEdit={(body) => actions.edit(n.id, body)} onRemove={() => remove([n.id])} />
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
                  remove(notes.map((n) => n.id))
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
  useSyncExternalStore(subscribe, () => version)
  const { note } = props
  const adjust = adjusts.get(note.id)
  const tried = adjust?.base && adjust.now ? adjustChanges(adjust.base, adjust.now).length > 0 : false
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
          {!note.drawing && (
            <button
              type="button"
              className={`mini page-note-adjust${adjust?.open ? ' on' : ''}${tried ? ' tried' : ''}`}
              aria-expanded={adjust?.open === true}
              title={t('Try the text size, colors and padding of this part on the page')}
              onClick={() => void toggleAdjust(note)}
            >
              {t('Adjust')}
            </button>
          )}
          <button type="button" className="mini page-note-x" aria-label={t('Delete note')} title={t('Delete note')} onClick={props.onRemove}>
            ×
          </button>
        </div>
        {adjust?.open && <AdjustRow note={note} adjust={adjust} />}
        <textarea ref={box} rows={2} value={note.body} placeholder={t('What to change here')} aria-label={t('Note')} onChange={(e) => props.onEdit(e.target.value)} onKeyDown={keys} />
      </div>
    </li>
  )
}

/** The five looks of a note's part, each as the page has it; one changed is shown bold. */
function AdjustRow(props: { note: PageNote; adjust: AdjustState }) {
  const { note, adjust } = props
  const { base, now } = adjust
  const off = !base || !now || adjust.problem !== null
  const changedName = (name: AdjustName) => !!base && !!now && base[name] !== now[name]
  const set = (name: AdjustName, value: string) => void setLook(note, name, value)
  const label = (name: AdjustName, text: string) => <span className={`adjust-label${changedName(name) ? ' changed' : ''}`}>{text}</span>
  const weights: string[] = now && !(ADJUST_WEIGHTS as readonly string[]).includes(now['font-weight']) ? [now['font-weight'], ...ADJUST_WEIGHTS] : [...ADJUST_WEIGHTS]
  const clear = !!now && isClearColor(now['background-color'])
  return (
    <div className="page-note-adjust-row" role="group" aria-label={t('Adjust')}>
      <label className="adjust-field">
        {label('font-size', t('Text size'))}
        <input
          type="number"
          min={1}
          max={400}
          step={1}
          disabled={off}
          aria-label={t('Text size')}
          value={now ? String(Math.round(parseFloat(now['font-size']) * 10) / 10) : ''}
          onChange={(e) => e.target.value !== '' && set('font-size', `${e.target.value}px`)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      <label className="adjust-field">
        {label('font-weight', t('Weight'))}
        <select disabled={off} aria-label={t('Weight')} value={now?.['font-weight'] ?? ''} onChange={(e) => set('font-weight', e.target.value)}>
          {!now && <option value="" />}
          {weights.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </label>
      <label className="adjust-field">
        {label('color', t('Text color'))}
        <input type="color" disabled={off} aria-label={t('Text color')} value={now ? hexOfColor(now.color) : '#000000'} onChange={(e) => set('color', e.target.value)} />
      </label>
      <label className="adjust-field">
        {label('background-color', t('Background'))}
        <input
          type="color"
          className={clear ? 'none' : undefined}
          disabled={off}
          aria-label={t('Background')}
          value={now ? hexOfColor(now['background-color']) : '#ffffff'}
          onChange={(e) => set('background-color', e.target.value)}
        />
        {clear && <span className="adjust-none">{t('None')}</span>}
      </label>
      <label className="adjust-field">
        {label('padding', t('Padding'))}
        <PaddingBox disabled={off} value={now?.padding ?? ''} onCommit={(v) => set('padding', v)} />
      </label>
      <button type="button" className="mini adjust-reset" disabled={off || !base || !now || adjustChanges(base, now).length === 0} onClick={() => void resetLooks(note)}>
        {t('Reset')}
      </button>
      {adjust.problem && (
        <span className="adjust-missing" role="status">
          {adjust.problem === 'busy' ? t('Another note is already adjusting this part.') : t('This part cannot be found on the page again, so it cannot be adjusted.')}
        </span>
      )}
    </div>
  )
}

/** The padding as text (`12px 20px`): taken when Enter is pressed or the box is left, not on each key. */
function PaddingBox(props: { value: string; disabled: boolean; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() && draft.trim() !== props.value) props.onCommit(draft.trim())
    setDraft(null)
  }
  return (
    <input
      type="text"
      disabled={props.disabled}
      aria-label={t('Padding')}
      value={draft ?? props.value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        else if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}
