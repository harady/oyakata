import type { IpcMain } from 'electron'
import { createBot, listBots, newBotConversation, removeBot, updateBot } from '../bots'
import { allowMoreWakesToday, botFailureSeen, botWakeInfo } from '../botWakes'

/** The bots' records and folders (see bots.ts). Their workbenches and conversations are the page's, in the app's state. */
export function registerBotsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('bots:list', () => listBots())
  ipcMain.handle('bots:create', (_e, draft: unknown) => createBot(draft))
  ipcMain.handle('bots:update', (_e, id: unknown, change: unknown) => updateBot(id, change))
  ipcMain.handle('bots:new-conversation', (_e, id: unknown) => newBotConversation(id))
  ipcMain.handle('bots:remove', (_e, id: unknown) => removeBot(id))
  ipcMain.handle('bots:wakes', () => Object.fromEntries(listBots().map((b) => [b.id, botWakeInfo(b)])))
  ipcMain.handle('bots:allow-more', (_e, id: unknown) => {
    if (listBots().some((b) => b.id === id)) allowMoreWakesToday(id as string)
  })
  ipcMain.on('bots:failure-seen', (_e, id: unknown, at: unknown) => {
    if (typeof id === 'string' && typeof at === 'number') botFailureSeen(id, at)
  })
}
