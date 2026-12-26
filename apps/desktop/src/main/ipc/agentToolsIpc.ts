// What an agent has at hand in a folder: MCP servers, the project's tools and instructions, commands and previews.
import { app, type IpcMain } from 'electron'
import { accountOfFolder, acpForksChat, type McpAddRequest, type McpScope, parseState, type VendorId } from '@oyakata/core'
import type { CodexMcpChange } from '../../shared/api'
import { previewTrusted, terminalAsksAbout } from '../folderTrust'
import { agentHere } from '../agentHere'
import { accountFolder } from './agentCheckIpc'
import { appState, sessionById } from '../appState'
import { codexSkills } from '../codexAppServerSessions'
import { discoveredCommands } from '../composerSources'
import { acpCommandNames, acpCommands } from '../acpSessions'
import { streamCommandsNow } from '../claudeStreamSessions'
import { previewProjectRoot } from '../pathChecks'
import { projectPreviews } from '../projectPreviews'
import { codexMcpChange, codexMcpList } from '../codexMcp'
import { mcpAdd, mcpList, mcpLogin, mcpLogout, mcpRemove, mcpSwitch } from '../mcpManage'
import { projectTools } from '../projectTools'
import { createInstructionFile, instructionFiles } from '../instructionFiles'
import { claudeMessageName } from '../sessionHooks'
import { madeFrom } from '../worktrees'

/** Oyakata's own: a question answered in a copy of the chat, over the box. */
const BTW_COMMAND = { name: 'btw', description: 'Ask a side question without interrupting the chat', kind: 'command' as const }

/** Oyakata's own: copies the chat into a new tab (see FORK_CHAT_EVENT). */
const FORK_COMMAND = { name: 'fork', description: 'Copy this conversation to a new chat', kind: 'command' as const }

export function registerAgentToolsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('project:tools', (_e, folder: unknown) => projectTools(folder))
  ipcMain.handle('project:instructions', (_e, folder: unknown) => instructionFiles(folder))
  ipcMain.handle('project:instructions-create', (_e, folder: unknown, name: unknown) => createInstructionFile(folder, name))
  // `account`: the folder of the one asked about; none for the usual one.
  const claudeAgent = (account: unknown) => {
    const state = parseState(appState())
    return { ...agentHere(state?.settings, 'claude', accountOfFolder(state?.settings, 'claude', accountFolder('claude', account))), settings: state?.settings }
  }
  const codexAgent = (account: unknown) => {
    const state = parseState(appState())
    return { ...agentHere(state?.settings, 'codex', accountOfFolder(state?.settings, 'codex', accountFolder('codex', account))), settings: state?.settings, version: app.getVersion() }
  }
  ipcMain.handle('codex-mcp:list', (_e, folder: unknown, account: unknown) => codexMcpList(folder, codexAgent(account)))
  ipcMain.handle('codex-mcp:change', (_e, folder: unknown, change: CodexMcpChange, account: unknown) => codexMcpChange(folder, change, codexAgent(account)))
  const mcpName = (name: unknown) => typeof name === 'string' ? name : ''
  ipcMain.handle('mcp:list', (_e, folder: unknown, account: unknown) => mcpList(folder, claudeAgent(account)))
  ipcMain.handle('mcp:add', (_e, folder: unknown, request: unknown, account: unknown) =>
    mcpAdd(folder, request && typeof request === 'object' ? request as McpAddRequest : {} as McpAddRequest, claudeAgent(account)))
  ipcMain.handle('mcp:remove', (_e, folder: unknown, name: unknown, scope: unknown, account: unknown) =>
    mcpRemove(folder, mcpName(name), typeof scope === 'string' ? scope as McpScope : undefined, claudeAgent(account)))
  ipcMain.handle('mcp:login', (_e, folder: unknown, name: unknown, account: unknown) => mcpLogin(folder, mcpName(name), claudeAgent(account)))
  ipcMain.handle('mcp:logout', (_e, folder: unknown, name: unknown, account: unknown) => mcpLogout(folder, mcpName(name), claudeAgent(account)))
  ipcMain.handle('mcp:switch', (_e, folder: unknown, name: unknown, enabled: unknown) => mcpSwitch(folder, mcpName(name), enabled === true))
  ipcMain.handle('preview:configurations', async (_event, folder: unknown) => {
    if (typeof folder !== 'string') return { entries: [] }
    try {
      const root = await previewProjectRoot(folder)
      const { entries, problems } = await projectPreviews(root)
      // Only what runs something of the folder asks for trust in it: an address is opened as it is shown.
      return { entries, problems, ...(entries.some((entry) => 'command' in entry) && !(await previewTrusted(root)) ? { trust: madeFrom(root) ?? root } : {}) }
    } catch {
      return { entries: [], invalid: true }
    }
  })
  ipcMain.handle('terminal:trust', (_e, vendor: unknown, folder: unknown, worktree: unknown) =>
    typeof vendor === 'string' && typeof folder === 'string' ? terminalAsksAbout(vendor as VendorId, folder, worktree === true) : null)
  // The chat box's pickers: an agent's commands and skills (those a chat with no terminal said it
  // takes, then those on disk), and a folder's files.
  ipcMain.handle('composer:commands', async (_e, vendor: unknown, cwd: unknown, sessionId: unknown) => {
    if (typeof vendor !== 'string' || typeof cwd !== 'string') return []
    if (typeof sessionId !== 'string') return discoveredCommands(vendor, cwd)
    const session = sessionById(sessionId)
    const onDisk = discoveredCommands(vendor, cwd, session?.account?.folder, codexSkills(sessionId))
    return [...await streamCommandsNow(sessionId, onDisk), ...acpCommands(sessionId), ...(session && acpForksChat(session.vendor) ? [FORK_COMMAND, BTW_COMMAND] : []), ...onDisk]
  })
  ipcMain.handle('composer:acp-command-names', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? acpCommandNames(sessionId) : null))
  ipcMain.handle('agent:messageName', (_e, vendorSessionId: unknown) =>
    typeof vendorSessionId === 'string' ? claudeMessageName(vendorSessionId) : null,
  )
}
