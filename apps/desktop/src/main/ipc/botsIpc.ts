import type { IpcMain } from 'electron'
import { botMemoryHistory, hasBotMemoryHistory, restoreBotMemory } from '../botMemoryHistory'
import { createBot, listBots, newBotConversation, removeBot, updateBot } from '../bots'
import { allowMoreWakesToday, botFailurePauseIs, botFailureSeen, botUnpaused, botWakeInfo, botWorkInUse, lookAroundTurnedOn, lookFailureSeen } from '../botWakes'

/** The bots' records and folders (see bots.ts). Their workbenches and conversations are the page's, in the app's state. */
export function registerBotsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('bots:list', () => listBots())
  ipcMain.handle('bots:has-memory-history', (_e, id: unknown) => hasBotMemoryHistory(id))
  ipcMain.handle('bots:memory-history', (_e, id: unknown) => botMemoryHistory(id))
  ipcMain.handle('bots:restore-memory', (_e, id: unknown, at: unknown, preview: unknown, current: unknown) => restoreBotMemory(id, at, preview, current))
  ipcMain.handle('bots:create', (_e, draft: unknown) => createBot(draft))
  ipcMain.handle('bots:update', (_e, id: unknown, change: unknown) => {
    const result = updateBot(id, change)
    if (result.ok && (change as { paused?: unknown } | null)?.paused === false) botUnpaused(result.bot.id)
    // Looking around turned on again (or its settings saved with it on): its failed looks count from none.
    if (result.ok && result.bot.lookAround && (change as { lookAround?: unknown } | null)?.lookAround) lookAroundTurnedOn(result.bot.id)
    return result
  })
  ipcMain.handle('bots:new-conversation', (_e, id: unknown) => newBotConversation(id))
  ipcMain.handle('bots:remove', (_e, id: unknown) => removeBot(id))
  ipcMain.handle('bots:wakes', () => Object.fromEntries(listBots().map((b) => [b.id, botWakeInfo(b)])))
  ipcMain.handle('bots:work-in-use', (_e, sessionId: unknown) => typeof sessionId === 'string' && botWorkInUse(sessionId))
  ipcMain.handle('bots:allow-more', (_e, id: unknown) => {
    if (listBots().some((b) => b.id === id)) allowMoreWakesToday(id as string)
  })
  ipcMain.on('bots:failure-seen', (_e, id: unknown, at: unknown) => {
    if (typeof id === 'string' && typeof at === 'number') botFailureSeen(id, at)
  })
  ipcMain.on('bots:look-failure-seen', (_e, id: unknown, at: unknown) => {
    if (typeof id === 'string' && typeof at === 'number') lookFailureSeen(id, at)
  })
  // "Resume" in Your turn: only the pause it showed, not a newer one, nor one kept paused since.
  ipcMain.handle('bots:failure-resume', (_e, id: unknown, at: unknown) => {
    if (typeof id !== 'string' || typeof at !== 'number' || !botFailurePauseIs(id, at)) return false
    const result = updateBot(id, { paused: false })
    if (result.ok) botUnpaused(id)
    return result.ok
  })
}
