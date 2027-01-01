import { shell, type IpcMain } from 'electron'
import { parsePlace } from '@oyakata/core'
import { execFileHidden } from '../../shared/hiddenChild'
import { conversationGone } from '../conversationGone'
import { claudeOpenElsewhere } from '../claudeOpenElsewhere'
import { askAgentConversations } from '../acpHistory'
import { removeConversation } from '../conversationRemoval'
import { pipeCommand } from '../pipeCommand'
import { subagentTurns } from '../subagentRecords'
import { historyTogether } from '../historyTogether'
import { machinesReached } from '../machineReady'
import { askPastThere, openElsewhereThere, pastThere } from '../pastThere'
import { deletePastConversation, launchParentOf, listPastConversations, pastConversationDetails, pastTranscript, recentAgentFolders, searchPastConversations } from '../history'

/** `codex delete` for one conversation, in the Codex folder that holds it: Codex clears its own lists too. */
function codexDelete(id: string, home: string): Promise<void> {
  const env = { ...process.env, CODEX_HOME: home }
  const program = pipeCommand('codex', env)
  return new Promise((resolve, reject) => {
    // --force: no question on the terminal (the app asked already); it takes the conversation's ID.
    execFileHidden(program.file, [...program.args, 'delete', '--force', id], { env, timeout: 60_000 }, (error) => (error ? reject(error) : resolve()))
  })
}

export function registerHistoryIpc(ipcMain: IpcMain): void {
  // Past conversations of the agents, from their own files (the History tab, the jump palette).
  ipcMain.handle('history:list', (e, limit: unknown, fresh: unknown, vendors: unknown) => listPastConversations(limit, fresh, vendors, `window ${e.sender.id}`).then((list) => {
    const there = pastThere(vendors)
    return { ...historyTogether(list, there, limit), there: there.map((c) => c.file) }
  }))
  ipcMain.handle('history:ask', (_e, vendors: unknown, fresh: unknown) => askAgentConversations(vendors, fresh))
  ipcMain.handle('history:askThere', (_e, fresh: unknown) => askPastThere(machinesReached(), fresh === true))
  ipcMain.handle('history:search', (e, word: unknown, vendors: unknown) => searchPastConversations(word, vendors, `window ${e.sender.id}`))
  ipcMain.handle('history:folders', () => recentAgentFolders())
  ipcMain.handle('history:details', (_e, file: unknown, vendor: unknown) => pastConversationDetails(file, vendor))
  ipcMain.handle('history:delete', (_e, file: unknown, vendor: unknown) => deletePastConversation(file, vendor, (target) => removeConversation(target, { trash: (path) => shell.trashItem(path), codexDelete })))
  ipcMain.handle('history:launchParent', (_e, vendorSessionId: unknown) => launchParentOf(vendorSessionId))
  ipcMain.handle('history:gone', (_e, vendor: unknown, id: unknown, command: unknown) => conversationGone(vendor, id, command))
  // Codex says so itself as it refuses one (see saysOpenElsewhere); the others leave no sign to go by.
  ipcMain.handle('history:openElsewhere', (_e, vendor: unknown, id: unknown, folder: unknown) => {
    if (vendor !== 'claude' || typeof id !== 'string') return false
    const machine = typeof folder === 'string' ? parsePlace(folder)?.machine : null
    return machine ? openElsewhereThere(machine, id) : claudeOpenElsewhere(id)
  })
  ipcMain.handle('history:transcript', (_e, file: unknown, vendor: unknown) => pastTranscript(file, vendor))
  // A subagent of a session, read where its hook said it keeps its conversation (never a path from a window).
  ipcMain.handle('agent:child-turns', (_e, sessionId: unknown, agentId: unknown) => subagentTurns(sessionId, agentId))
}
