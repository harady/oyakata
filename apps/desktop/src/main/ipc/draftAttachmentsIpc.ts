import type { IpcMain } from 'electron'
import { parsePlace } from '@oyakata/core'
import { appState, sessionById } from '../appState'
import type { DraftAttachments } from '../draftAttachments'
import { openWindows } from '../mainContext'

export function hasDraftSession(id: unknown): id is string {
  if (typeof id !== 'string') return false
  const sessions = (appState() as { sessions?: unknown } | null)?.sessions
  return Array.isArray(sessions) && sessions.some((session) => session?.id === id && !session.draft)
}

function draftAttachmentsChanged(id: string, from: number): void {
  for (const w of openWindows()) {
    if (w.win.webContents.id !== from) w.win.webContents.send('draft-attachments:changed', id, false)
  }
}

/** `draftAttachments` is made once the data folder is set (see index.ts). */
export function registerDraftAttachmentsIpc(ipcMain: IpcMain, draftAttachments: DraftAttachments): void {
  ipcMain.handle('draft-attachments:list', (_e, id: unknown) => hasDraftSession(id) ? draftAttachments.list(id) : [])
  ipcMain.handle('draft-attachments:add', async (e, id: unknown, source: unknown) => {
    if (!hasDraftSession(id)) return null
    const attachment = await draftAttachments.add(id, source, parsePlace(sessionById(id)?.cwd ?? '')?.machine?.name)
    if (attachment && 'id' in attachment) draftAttachmentsChanged(id, e.sender.id)
    return attachment
  })
  ipcMain.handle('draft-attachments:remove', async (e, id: unknown, files: unknown) => {
    if (!hasDraftSession(id) || !Array.isArray(files) || files.length > 32 || files.some((file) => typeof file !== 'string')) return false
    try {
      await draftAttachments.remove(id, files)
      return true
    } finally {
      // Even after a partial removal, the remaining files are what all windows should show.
      draftAttachmentsChanged(id, e.sender.id)
    }
  })
  ipcMain.handle('draft-attachments:prepare', (_e, id: unknown, file: unknown) =>
    hasDraftSession(id) && typeof file === 'string' ? draftAttachments.prepare(id, file) : null)
  ipcMain.handle('draft-attachments:finish-send', (_e, id: unknown, files: unknown, sent: unknown) => {
    if (typeof id === 'string' && Array.isArray(files) && files.length <= 32 && files.every((file) => typeof file === 'string')) {
      // The session can have closed while its composer was sending.
      return draftAttachments.finishSend(id, files, sent === true)
    }
  })
}
