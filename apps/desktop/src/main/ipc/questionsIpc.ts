// What waits for the person to answer: permission prompts, secrets and the use of the browser.
import type { IpcMain } from 'electron'
import type { ApprovalAnswer } from '@oyakata/core'
import { answerApproval, pendingApprovals, releaseSession } from '../approvals'
import { answerSecret, pendingSecrets } from '../secrets'
import { answerBrowserAccess, pendingBrowserAccess } from '../agentBrowser'
import { terminalWindows, windowOf } from '../mainContext'
import { chatsShownChanged, readWorkbench } from '../viewers'

export function registerQuestionsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('approval:pending', () => pendingApprovals())
  // The value of a secret goes by this channel and no other: to the file, never to a reply or a log.
  ipcMain.handle('secret:pending', () => pendingSecrets())
  ipcMain.handle('secret:answer', (_e, id: unknown, value: unknown) => answerSecret(id, value))
  ipcMain.handle('browser-access:pending', () => pendingBrowserAccess())
  ipcMain.handle('browser-access:answer', (_e, id: unknown, answer: unknown) => answerBrowserAccess(id, answer))
  ipcMain.handle('approval:answer', (_e, id: string, answer: ApprovalAnswer) => answerApproval(id, answer))
  // Escape or Ctrl+C in the terminal declined the prompt there.
  ipcMain.on('approval:release', (_e, sessionId: string) => releaseSession(sessionId, { hooksOnly: true }))
  ipcMain.on('approval:chats', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.chats = ids
    chatsShownChanged()
    if (terminalWindows.size) readWorkbench(w)
  })
}
