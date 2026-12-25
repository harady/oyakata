// Notes written on what the app shows, for an agent: on parts of web pages, on a folder's changes and on a
// document. They are kept with the state and go to a session as one message.

import type { RefObject } from 'react'
import {
  aboutFolder,
  addDiffNote,
  addDocumentNote,
  addPageNote,
  canSendDiffNote,
  diffNoteTargets,
  diffNotesMessage,
  diffNotesOf,
  documentNotesMessage,
  documentNotesOf,
  editDiffNote,
  editPageNote,
  markDiffNotesSent,
  notesInFolder,
  otherProjectFolders,
  pageNoteTargets,
  pageNotesOf,
  removeDiffNotes,
  removePageNotes,
  sessionsInLayout,
  setDiffNoteResolved,
  type AppState,
  type ChatAttachment,
  type DiffNote,
  type PageNote,
  type Session,
  type SessionStatus,
  type Workbench,
} from '@oyakata/core'
import type { DocumentNotes } from '../documentNotes'
import type { PageNotesActions } from '../pageNotes'
import * as terminals from '../terminalPool'
import { pathsOf } from '../terminalSearch'

export function createNotes(ctx: {
  state: AppState
  stateRef: RefObject<AppState | null>
  update: (fn: (s: AppState) => AppState) => void
  statuses: Readonly<Record<string, SessionStatus>>
  /** The workbench shown, and the session in use in it. */
  wb: Workbench
  shownSession: Session | undefined
  /** The folder whose changes are shown beside it. */
  sideFolder: string | null
  folderOfFile: (path: string) => string | null
}) {
  const { state, stateRef, update, statuses, wb, shownSession, sideFolder, folderOfFile } = ctx
  /**
   * Sends notes for an agent (on a diff, on a page) to a session as one message, with any files.
   * Running here: sent at once. Else taken up (unseen when not shown), and sent once its agent has
   * drawn its prompt. Whether it went.
   */
  const deliverNotes = async (targetId: string, text: string, attachments: readonly ChatAttachment[] = []) => {
    const session = stateRef.current?.sessions.find((s) => s.id === targetId)
    if (!session) return false
    const status = terminals.statusOf(targetId)
    return terminals.drawsHere(targetId) && status !== 'not-started' && status !== 'exited'
      ? terminals.sendMessage(targetId, text, session.vendor, attachments)
      : await new Promise<boolean>((done) => {
          if (!terminals.drawsHere(targetId)) terminals.startHidden(session)
          terminals.sendWhenReady(targetId, text, done, { vendor: session.vendor, attachments, source: 'composer' })
        })
  }
  // Notes on parts of web pages, kept with the state; they go to an agent: the one in use first,
  // then those shown here. A page let go takes its notes (forgetClosedPages).
  const pageNotesSending: PageNotesActions = {
    notesOf: (pageId: string) => pageNotesOf(state, pageId),
    add: (note: PageNote) => update((s) => addPageNote(s, note)),
    edit: (id: string, body: string) => update((s) => editPageNote(s, id, body)),
    remove: (ids: readonly string[]) => update((s) => removePageNotes(s, ids)),
    targets: pageNoteTargets(state, shownSession && !shownSession.draft ? shownSession.id : null, new Set(sessionsInLayout(wb.layout))).map((s) => ({
      id: s.id,
      title: s.title,
      vendor: s.vendor,
      status: statuses[s.id] ?? terminals.statusOf(s.id),
    })),
    send: deliverNotes,
  }
  // Notes on the folder's changes, for an agent: kept with the state, sent together as one message.
  const notesIn = (folder: string) => ({
    targets: diffNoteTargets(state, folder, shownSession?.id ?? null, (s) => otherProjectFolders(state.settings, s).includes(folder)).map((s) => ({
      id: s.id,
      title: s.title,
      vendor: s.vendor,
      status: statuses[s.id] ?? terminals.statusOf(s.id),
    })),
    edit: (id: string, body: string) => update((s) => editDiffNote(s, id, body)),
    resolve: (id: string, resolved: boolean) => update((s) => setDiffNoteResolved(s, id, resolved)),
    remove: (ids: readonly string[]) => update((s) => removeDiffNotes(s, ids)),
    send: async (targetId: string, ids: readonly string[], message: (notes: readonly DiffNote[]) => string = diffNotesMessage) => {
      const chosen = new Set(ids)
      const notes = notesInFolder(stateRef.current ?? state, folder).filter((n) => chosen.has(n.id) && canSendDiffNote(n))
      if (!notes.length) return false
      const target = stateRef.current?.sessions.find((s) => s.id === targetId)
      const said = message(notes)
      const sent = await deliverNotes(targetId, target ? aboutFolder(target, folder, said) : said)
      if (sent) update((s) => markDiffNotesSent(s, notes.map((n) => n.id)))
      return sent
    },
    copy: (ids: readonly string[], message: (notes: readonly DiffNote[]) => string = diffNotesMessage) => {
      const chosen = new Set(ids)
      window.oyakata.copyText(message(notesInFolder(state, folder).filter((n) => chosen.has(n.id))))
    },
  })
  const sideNotes = sideFolder
    ? {
        ...notesIn(sideFolder),
        notes: diffNotesOf(state, sideFolder),
        add: (note: Omit<Parameters<typeof addDiffNote>[1], 'folder'>) => update((s) => addDiffNote(s, { ...note, folder: sideFolder })),
      }
    : undefined
  /** Notes on a document in a session's folder (see documentNotes.tsx). */
  const notesOnFile = (path: string): DocumentNotes | undefined => {
    const folder = /\.(?:md|markdown|mdown|mkd)$/i.test(path) ? folderOfFile(path) : null
    const file = folder ? pathsOf(path, folder).relative?.replaceAll('\\', '/') : null
    if (!folder || !file) return undefined
    const kept = notesIn(folder)
    return {
      ...kept,
      notes: documentNotesOf(state, folder, file),
      add: (note) => update((s) => addDocumentNote(s, { ...note, folder, file })),
      send: (targetId, ids, lineOf) => kept.send(targetId, ids, (notes) => documentNotesMessage(notes, lineOf)),
      copy: (ids, lineOf) => kept.copy(ids, (notes) => documentNotesMessage(notes, lineOf)),
    }
  }
  return { pageNotesSending, sideNotes, notesOnFile }
}
