import type { IpcMain } from 'electron'
import { launchParentOf, listPastConversations, pastConversationDetails, pastTranscript, recentAgentFolders } from '../history'

export function registerHistoryIpc(ipcMain: IpcMain): void {
  // Past conversations of the agents, from their own files (the History tab, the jump palette).
  ipcMain.handle('history:list', (_e, limit: unknown, fresh: unknown, vendors: unknown) => listPastConversations(limit, fresh, vendors))
  ipcMain.handle('history:folders', () => recentAgentFolders())
  ipcMain.handle('history:details', (_e, file: unknown, vendor: unknown) => pastConversationDetails(file, vendor))
  ipcMain.handle('history:launchParent', (_e, vendorSessionId: unknown) => launchParentOf(vendorSessionId))
  ipcMain.handle('history:transcript', (_e, file: unknown, vendor: unknown) => pastTranscript(file, vendor))
}
