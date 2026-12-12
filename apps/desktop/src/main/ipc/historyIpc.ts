import type { IpcMain } from 'electron'
import { subagentTurns } from '../subagentRecords'
import { deletePastConversation, launchParentOf, listPastConversations, pastConversationDetails, pastTranscript, recentAgentFolders } from '../history'

export function registerHistoryIpc(ipcMain: IpcMain): void {
  // Past conversations of the agents, from their own files (the History tab, the jump palette).
  ipcMain.handle('history:list', (_e, limit: unknown, fresh: unknown, vendors: unknown) => listPastConversations(limit, fresh, vendors))
  ipcMain.handle('history:folders', () => recentAgentFolders())
  ipcMain.handle('history:details', (_e, file: unknown, vendor: unknown) => pastConversationDetails(file, vendor))
  ipcMain.handle('history:delete', (_e, file: unknown, vendor: unknown) => deletePastConversation(file, vendor))
  ipcMain.handle('history:launchParent', (_e, vendorSessionId: unknown) => launchParentOf(vendorSessionId))
  ipcMain.handle('history:transcript', (_e, file: unknown, vendor: unknown) => pastTranscript(file, vendor))
  // A subagent of a session, read where its hook said it keeps its conversation (never a path from a window).
  ipcMain.handle('agent:child-turns', (_e, sessionId: unknown, agentId: unknown) => subagentTurns(sessionId, agentId))
}
