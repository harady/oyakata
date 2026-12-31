import { BrowserWindow, dialog, type IpcMain } from 'electron'
import { acpAgentArgs, type ChatEntry, type VendorId } from '@oyakata/core'
import { acpChatItems, acpUnwatch, acpWatch, isAcpSession } from '../acpSessions'
import { isWorkingStatus, sessionById } from '../appState'
import { exportTo } from '../exportFile'
import { handoffSource } from '../handoffSource'
import { exportMarkdown, findInChat, glimpseChat, outlineChat, readChatPart, readConversation, readNewerChat, readOlderChat, readToolDetail, unwatchChat, watchChat } from '../chatWatch'
import type { HistoryLine } from '../../shared/api'
import { sessionFolders, statuses } from '../mainContext'
import { isTestRun } from '../hiddenRun'

/** A part is read this much later (OYAKATA_TEST_CHAT_PART_MS, in a hidden run only): a check picks another meanwhile. */
const testPartWait = isTestRun() ? Number(process.env.OYAKATA_TEST_CHAT_PART_MS) || 0 : 0

/** Who follows a session's chat: a window's page, by its id. */
const chatKey = (pageId: number, sessionId: string): string => `${pageId}\n${sessionId}`

export function registerChatIpc(ipcMain: IpcMain): void {
  ipcMain.handle('chat:export', async (e, id: unknown, conversation: unknown) => {
    if (typeof id !== 'string' || typeof conversation !== 'string') return 'unreadable'
    const session = sessionById(id)
    if (!session || session.clearedAt || session.vendorSessionId !== conversation ||
        (session.vendor !== 'claude' && session.vendor !== 'codex')) return 'unreadable'
    if (isWorkingStatus(statuses.get(id)?.status)) return 'busy'
    const text = await exportMarkdown(session.vendor, conversation).catch(() => null)
    const current = sessionById(id)
    if (!text || e.sender.isDestroyed() || current?.vendorSessionId !== conversation || current.clearedAt) return 'unreadable'
    if (isWorkingStatus(statuses.get(id)?.status)) return 'busy'
    try {
      const window = BrowserWindow.fromWebContents(e.sender)
      const options = { defaultPath: 'conversation.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }
      const picked = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options))
      if (picked.canceled || !picked.filePath) return 'canceled'
      return await exportTo(picked.filePath, text) ? 'saved' : 'failed'
    } catch {
      return 'failed'
    }
  })

  // The chat view follows the vendor's own conversation file, read only (an agent run over ACP: the
  // chat its messages make). Each window's page follows on its own, from where it got to: two
  // windows showing one chat each get all of it.
  ipcMain.handle('chat:watch', (e, sessionId: string, vendor: unknown, vendorSessionId: unknown, from: unknown, fromEnd: unknown) => {
    if (typeof sessionId !== 'string') return false
    const page = e.sender
    const send = (entries: ChatEntry[], reset: boolean, at: number, caughtUp = true, before?: number) => !page.isDestroyed() && page.send('chat:entries', sessionId, entries, reset, at, caughtUp, before)
    if (isAcpSession(sessionId) || (typeof vendor === 'string' && acpAgentArgs(vendor as VendorId) !== null)) return acpWatch(sessionId, String(page.id), send)
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return false
    const name = () => `"${sessionById(sessionId)?.title ?? sessionId}"`
    return watchChat(chatKey(page.id, sessionId), vendor, vendorSessionId, send, typeof from === 'number' ? from : 0, () => sessionFolders.get(sessionId), name, fromEnd === true)
  })
  // What comes before the end of a long conversation a page was given (see watchChat's fromEnd).
  ipcMain.handle('chat:older', async (_e, vendor: unknown, vendorSessionId: unknown, before: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || typeof before !== 'number') return { entries: [], from: 0 }
    try {
      return await readOlderChat(vendor, vendorSessionId, before)
    } catch {
      return { entries: [], from: 0 }
    }
  })
  // A part of a conversation elsewhere than the chat has read (a match its find found there), and
  // what comes after the part read, towards its end.
  ipcMain.handle('chat:part', async (_e, vendor: unknown, vendorSessionId: unknown, at: unknown, newer: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || !Number.isSafeInteger(at) || (at as number) < 0) return null
    try {
      if (testPartWait && newer !== true) await new Promise((wait) => setTimeout(wait, testPartWait))
      return await (newer === true ? readNewerChat(vendor, vendorSessionId, at as number) : readChatPart(vendor, vendorSessionId, at as number))
    } catch {
      return null
    }
  })
  // How long a long conversation's chat would be, turn by turn, for the parts it has not read.
  ipcMain.handle('chat:outline', async (_e, vendor: unknown, vendorSessionId: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return null
    try {
      return await outlineChat(vendor, vendorSessionId)
    } catch {
      return null
    }
  })
  // What some turns of a long conversation the chat has not read show first and last, for its
  // scrollbar's thumb to be dragged through them.
  ipcMain.handle('chat:glimpse', async (_e, vendor: unknown, vendorSessionId: unknown, turns: unknown) => {
    const line = (at: unknown): at is number => Number.isSafeInteger(at) && (at as number) >= -1
    const turn = (t: unknown): t is [number, number] => Array.isArray(t) && t.length === 2 && line(t[0]) && line(t[1])
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || !Array.isArray(turns) || turns.length > 100 || !turns.every(turn)) return null
    try {
      return await glimpseChat(vendor, vendorSessionId, turns)
    } catch {
      return null
    }
  })
  // The chat's find, in the parts of a long conversation the chat has not read.
  ipcMain.handle('chat:find', async (e, sessionId: unknown, vendor: unknown, vendorSessionId: unknown, query: unknown, ranges: unknown) => {
    const line = (value: unknown): value is HistoryLine => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const { file, at, length, size, digest } = value as HistoryLine
      return typeof file === 'string' && typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest)
        && Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(length) && length > 0 && length <= 3 * 1024 * 1024
        && Number.isSafeInteger(size) && size >= at + length
    }
    const range = (r: unknown): r is [number, number | null] =>
      Array.isArray(r) && r.length === 2 && Number.isSafeInteger(r[0]) && r[0] >= 0 && (r[1] === null || (Number.isSafeInteger(r[1]) && r[1] >= r[0]))
    if (
      typeof sessionId !== 'string' || (vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' ||
      typeof query !== 'string' || query.length > 1000 || !(line(ranges) || (Array.isArray(ranges) && ranges.length <= 64 && ranges.every(range)))
    ) return null
    try {
      return await findInChat(chatKey(e.sender.id, sessionId), vendor, vendorSessionId, query, ranges)
    } catch {
      return null
    }
  })
  ipcMain.on('chat:unwatch', (e, sessionId: string) => {
    unwatchChat(chatKey(e.sender.id, sessionId))
    acpUnwatch(sessionId, String(e.sender.id))
  })
  // Old tool calls read again in full when the chat opens one (the page keeps them short).
  ipcMain.handle('chat:toolDetail', async (_e, vendor: unknown, vendorSessionId: unknown, toolIds: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || !Array.isArray(toolIds)) return []
    try {
      return await readToolDetail(vendor, vendorSessionId, toolIds.filter((id): id is string => typeof id === 'string'))
    } catch {
      return []
    }
  })
  ipcMain.handle('chat:handoff-source', async (_e, sessionId: unknown) => {
    const session = typeof sessionId === 'string' ? sessionById(sessionId) : undefined
    if (!session) return { items: [], path: null }
    try {
      return await handoffSource(session, acpChatItems(session.id))
    } catch {
      return { items: [], path: null }
    }
  })
  ipcMain.handle('chat:read', async (_e, vendor: unknown, vendorSessionId: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return { entries: [], path: null }
    try {
      return await readConversation(vendor, vendorSessionId)
    } catch {
      return { entries: [], path: null }
    }
  })
}
