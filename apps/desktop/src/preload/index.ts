import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { StatePatch, AgentInfo, ApprovalRequest, SecretRequest, TurnEnd, AttentionMarks, ChatEntry, ClaudeNames, WindowCliRequest, SessionStatus, ClaudeStreamEvent, ClaudeTask } from '@oyakata/core'
import type { AgentEvent, KeepAwakeStatus, OyakataApi, SessionAnnouncement, StatusSource, TerminalEarlier, TerminalSize, UpdateStatus } from '../shared/api'
import { botsApi } from './bots'
import { phoneApi } from './phone'
import { gitApi } from './git'
import { machinesApi } from './machines'
import { pullRequestsApi } from './pullRequests'
import { worktreesApi } from './worktrees'
import { filesApi } from './files'
import { settingsFileApi } from './settingsFile'
import { browserApi } from './browser'
import { usageApi } from './usage'

const api: OyakataApi = {
  ...usageApi,
  ...browserApi,
  ...filesApi,
  ...settingsFileApi,
  ...worktreesApi,
  ...pullRequestsApi,
  ...gitApi,
  ...machinesApi,
  ...phoneApi,
  ...botsApi,
  platform: process.platform,
  // Tests set OYAKATA_LANGUAGE=en so they read the same words on any system.
  languageOverride: process.env.OYAKATA_LANGUAGE ?? '',
  appInfo: () => ipcRenderer.invoke('app:info'),
  telemetryBlock: () => ipcRenderer.invoke('telemetry:block'),
  countFeature: (feature) => ipcRenderer.send('telemetry:feature', feature),
  projectTools: (folder) => ipcRenderer.invoke('project:tools', folder),
  instructionFiles: (folder) => ipcRenderer.invoke('project:instructions', folder),
  createInstructionFile: (folder, name) => ipcRenderer.invoke('project:instructions-create', folder, name),
  mcpList: (folder, account) => ipcRenderer.invoke('mcp:list', folder, account),
  mcpAdd: (folder, request, account) => ipcRenderer.invoke('mcp:add', folder, request, account),
  mcpRemove: (folder, name, scope, account) => ipcRenderer.invoke('mcp:remove', folder, name, scope, account),
  mcpLogin: (folder, name, account) => ipcRenderer.invoke('mcp:login', folder, name, account),
  mcpLogout: (folder, name, account) => ipcRenderer.invoke('mcp:logout', folder, name, account),
  mcpSwitch: (folder, name, enabled) => ipcRenderer.invoke('mcp:switch', folder, name, enabled),
  codexMcpList: (folder, account) => ipcRenderer.invoke('codex-mcp:list', folder, account),
  codexMcpChange: (folder, change, account) => ipcRenderer.invoke('codex-mcp:change', folder, change, account),
  streamFilesToRestore: (sessionId, messageId) => ipcRenderer.invoke('stream:files-to-restore', sessionId, messageId),
  streamContext: (sessionId) => ipcRenderer.invoke('stream:context', sessionId),
  streamAddDirectory: (sessionId, folder) => ipcRenderer.invoke('stream:add-directory', sessionId, folder),
  streamMcp: (sessionId, op) => ipcRenderer.invoke('stream:mcp', sessionId, op),
  memorySnapshot: () => ipcRenderer.invoke('app:memory'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  onUpdateStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, status: UpdateStatus) => listener(status)
    ipcRenderer.on('update:status', handler)
    return () => ipcRenderer.removeListener('update:status', handler)
  },
  restartToUpdate: () => ipcRenderer.send('update:restart'),
  windowMaximized: () => ipcRenderer.invoke('window:maximized'),
  onWindowMaximized: (listener) => {
    const handler = (_e: IpcRendererEvent, maximized: boolean) => listener(maximized)
    ipcRenderer.on('window:maximized', handler)
    return () => ipcRenderer.removeListener('window:maximized', handler)
  },
  updateKeepsSessions: () => ipcRenderer.invoke('update:keepsSessions'),
  onQuitAsked: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('app:quit-asked', handler)
    return () => ipcRenderer.removeListener('app:quit-asked', handler)
  },
  quitAsking: () => ipcRenderer.invoke('app:quit-asking'),
  runningOnQuit: () => ipcRenderer.invoke('app:quit-running'),
  answerQuit: (answer) => ipcRenderer.send('app:quit-answer', answer),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  setUpdateMode: (mode) => ipcRenderer.send('update:mode', mode),
  setUpdateFolder: (folder) => ipcRenderer.send('update:folder', folder),
  setInstallUpdatesOnQuit: (on) => ipcRenderer.send('update:installOnQuit', on),
  setSpellCheck: (on) => ipcRenderer.send('spelling:check', on),
  setUpdateChannel: (channel) => ipcRenderer.send('update:channel', channel),
  setKeepAwake: (mode) => ipcRenderer.send('awake:mode', mode),
  keepAwakeStatus: () => ipcRenderer.invoke('awake:status'),
  onKeepAwakeStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, status: KeepAwakeStatus) => listener(status)
    ipcRenderer.on('awake:status', handler)
    return () => ipcRenderer.removeListener('awake:status', handler)
  },
  openAtLogin: () => ipcRenderer.invoke('login:open'),
  setOpenAtLogin: (on) => ipcRenderer.invoke('login:set-open', on),
  loadState: () => ipcRenderer.invoke('state:load'),
  savedFileProblems: () => ipcRenderer.invoke('state:saved-file-problems'),
  diskFull: () => ipcRenderer.invoke('state:disk-full'),
  onDiskFull: (listener) => {
    const handler = (_e: unknown, full: boolean) => listener(full)
    ipcRenderer.on('disk:full', handler)
    return () => ipcRenderer.removeListener('disk:full', handler)
  },
  memoryIsLow: () => ipcRenderer.invoke('memory:is-low'),
  onLowMemory: (listener) => {
    const handler = (_e: unknown, low: boolean) => listener(low)
    ipcRenderer.on('memory:low', handler)
    return () => ipcRenderer.removeListener('memory:low', handler)
  },
  newPagesFromBefore: () => ipcRenderer.invoke('state:new-pages-before'),
  rememberModel: (vendor, model) => ipcRenderer.send('settings:remember-model', vendor, model),
  firstRun: () => ipcRenderer.invoke('first-run:get'),
  firstRunSeen: () => ipcRenderer.invoke('first-run:seen'),
  sendStatePatch: (n, patch) => ipcRenderer.send('state:patch', n, patch),
  onStateApplied: (listener) => {
    const handler = (_e: IpcRendererEvent, n: number) => listener(n)
    ipcRenderer.on('state:applied', handler)
    return () => ipcRenderer.removeListener('state:applied', handler)
  },
  onStatePatched: (listener) => {
    const handler = (_e: IpcRendererEvent, patch: StatePatch, n: number) => listener(patch, n)
    ipcRenderer.on('state:patched', handler)
    return () => ipcRenderer.removeListener('state:patched', handler)
  },
  openWindow: (workbenchId, at) => ipcRenderer.send('window:open', workbenchId, at),
  pointerOutside: () => ipcRenderer.invoke('window:pointer-outside'),
  workbenchesElsewhere: () => ipcRenderer.invoke('window:elsewhere'),
  agentStatuses: () => ipcRenderer.invoke('agent:statuses'),
  quietSessions: () => ipcRenderer.invoke('agent:quiet'),
  sessionResources: () => ipcRenderer.invoke('session:resources'),
  notStopped: () => ipcRenderer.invoke('session:not-stopped'),
  onNotStopped: (listener) => {
    const handler = (_e: unknown, list: Parameters<typeof listener>[0]) => listener(list)
    ipcRenderer.on('session:not-stopped-changed', handler)
    return () => ipcRenderer.removeListener('session:not-stopped-changed', handler)
  },
  stopAgain: (keys) => ipcRenderer.invoke('session:stop-again', keys),
  sessionUsage: (pids) => ipcRenderer.invoke('session:usage', pids),
  restartSessionHost: () => ipcRenderer.invoke('host:restart'),
  onHostRestarting: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[]) => listener(sessionIds)
    ipcRenderer.on('host:restarting', handler)
    return () => ipcRenderer.removeListener('host:restarting', handler)
  },
  onHostRestarted: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[], working: string[], background: string[]) => listener(sessionIds, working, background)
    ipcRenderer.on('host:restarted', handler)
    return () => ipcRenderer.removeListener('host:restarted', handler)
  },
  hostStopped: () => ipcRenderer.invoke('host:stopped-now'),
  onHostStoppedList: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[]) => listener(sessionIds)
    ipcRenderer.on('host:stopped-list', handler)
    return () => ipcRenderer.removeListener('host:stopped-list', handler)
  },
  onHostStopped: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[], working: string[], background: string[]) => listener(sessionIds, working, background)
    ipcRenderer.on('host:stopped', handler)
    return () => ipcRenderer.removeListener('host:stopped', handler)
  },
  resumeStopped: () => ipcRenderer.send('host:resume-stopped'),
  dismissStopped: () => ipcRenderer.send('host:dismiss-stopped'),
  hostSlow: () => ipcRenderer.invoke('host:is-slow'),
  onHostSlow: (listener) => {
    const handler = (_e: IpcRendererEvent, slow: boolean) => listener(slow)
    ipcRenderer.on('host:slow', handler)
    return () => ipcRenderer.removeListener('host:slow', handler)
  },
  reconnecting: () => ipcRenderer.invoke('machine:reconnecting'),
  machineConnected: (place) => ipcRenderer.invoke('machine:connected', place),
  onReconnecting: (listener) => {
    const handler = (_e: IpcRendererEvent, sessions: Parameters<typeof listener>[0]) => listener(sessions)
    ipcRenderer.on('machine:reconnecting', handler)
    return () => ipcRenderer.removeListener('machine:reconnecting', handler)
  },
  reconnectNow: (sessionId) => ipcRenderer.invoke('machine:reconnect-now', sessionId),
  networkBack: () => ipcRenderer.send('machine:network-back'),
  onTakenUp: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[]) => listener(sessionIds)
    ipcRenderer.on('machine:taken-up', handler)
    return () => ipcRenderer.removeListener('machine:taken-up', handler)
  },
  detachedTerminalIds: () => ipcRenderer.invoke('pty:detached-terminals'),
  onDetachedTerminalIds: (listener) => {
    const handler = (_e: IpcRendererEvent, ids: string[]) => listener(ids)
    ipcRenderer.on('pty:detached-terminals', handler)
    return () => ipcRenderer.removeListener('pty:detached-terminals', handler)
  },
  tabDragged: (tab) => ipcRenderer.send('tab:dragged', tab),
  onTabDragged: (listener) => {
    const handler = (_e: IpcRendererEvent, tab: { sessionId: string; workbenchId: string } | null) => listener(tab)
    ipcRenderer.on('tab:dragged', handler)
    return () => ipcRenderer.removeListener('tab:dragged', handler)
  },
  onOpenSettings: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('settings:open', handler)
    return () => ipcRenderer.removeListener('settings:open', handler)
  },
  onPutBack: (listener) => {
    ipcRenderer.on('window:put-back', listener)
    return () => ipcRenderer.removeListener('window:put-back', listener)
  },
  onWorkbenchesElsewhere: (listener) => {
    const handler = (_e: IpcRendererEvent, ids: string[]) => listener(ids)
    ipcRenderer.on('window:elsewhere', handler)
    return () => ipcRenderer.removeListener('window:elsewhere', handler)
  },
  showSessionInWindow: (workbenchId, sessionId, highlight, find) => ipcRenderer.send('window:show-session', workbenchId, sessionId, highlight, find),
  onConversationHistoryMove: (listener) => {
    const handler = (_e: IpcRendererEvent, step: -1 | 1, at: { x: number; y: number }) => listener(step, at)
    ipcRenderer.on('window:conversation-history', handler)
    return () => ipcRenderer.removeListener('window:conversation-history', handler)
  },
  keepQueued: (sessionId, messages, pause) => ipcRenderer.send('queue:keep', sessionId, messages, pause),
  takeQueued: (sessionIds, anew) => ipcRenderer.invoke('queue:take', sessionIds, anew),
  onOwnedTerminals: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[]) => listener(sessionIds)
    ipcRenderer.on('pty:owns', handler)
    return () => ipcRenderer.removeListener('pty:owns', handler)
  },
  keepSetup: (sessionId, setup) => ipcRenderer.send('worktree:keep-setup', sessionId, setup),
  takeSetup: (sessionId) => ipcRenderer.invoke('worktree:take-setup', sessionId),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  realFolder: (folder) => ipcRenderer.invoke('folder:real', folder),
  createScratchFolder: () => ipcRenderer.invoke('scratch:create'),
  agentMissing: (vendor, command, refresh) => ipcRenderer.invoke('agent:missing', vendor, command, refresh === true),
  checkAgent: (vendor, command, force, cwd, light, account) => ipcRenderer.invoke('agent:check', vendor, command, force === true, cwd, light === true, account),
  agentUpdate: (vendor) => ipcRenderer.invoke('agent:update', vendor),
  homeFolder: () => ipcRenderer.invoke('agent:home-folder'),
  defaultPermission: (vendor, cwd, account) => ipcRenderer.invoke('agent:default-permission', vendor, cwd, account),
  findAgents: (commands, force) => ipcRenderer.invoke('agent:find', commands, force === true),
  hasWindowsWslShell: () => ipcRenderer.invoke('shell:wsl-available'),
  findGitBash: () => ipcRenderer.invoke('shell:git-bash-path'),
  setTheme: (theme) => ipcRenderer.send('theme:set', theme),
  menuAction: (action) => ipcRenderer.send('menu:action', action),
  setLanguage: (language) => ipcRenderer.send('language:set', language),
  copyText: (text) => ipcRenderer.send('clipboard:write', text),
  copyFile: (path) => ipcRenderer.invoke('clipboard:file', path),
  saveCopy: (path, cwd) => ipcRenderer.invoke('file:save-copy', path, cwd),
  workingAtStart: () => ipcRenderer.invoke('working:atStart'),
  waitsToGoOn: (sessionId: string) => ipcRenderer.invoke('go-on:waits', sessionId),
  goOnTurn: (sessionId: string, shown: boolean, since?: number, cutOff?: boolean) => ipcRenderer.invoke('go-on:turn', sessionId, shown, since, cutOff),
  startTurn: (sessionId: string, since: number) => ipcRenderer.invoke('start:turn', sessionId, since),
  previousPageStorage: () => ipcRenderer.invoke('page-storage:previous'),
  pageStorageChanged: () => ipcRenderer.send('page-storage:changed'),
  pageDrawn: (drawn) => ipcRenderer.send('page:drawn', drawn),
  setShownSessions: (ids) => ipcRenderer.send('attention:shown', ids),
  notePrompt: (id, source) => ipcRenderer.send('attention:prompt', id, source),
  replyShown: (sessionId) => ipcRenderer.invoke('attention:reply-shown', sessionId),
  replyRead: (sessionId, shown) => ipcRenderer.send('attention:reply-read', sessionId, shown),
  setUnread: (sessionId, on, agentStart) => ipcRenderer.send('attention:set-unread', sessionId, on, agentStart),
  clearUnread: () => ipcRenderer.send('attention:clear-unread'),
  turnShown: (on) => ipcRenderer.send('attention:turn-shown', on),
  onAttention: (listener) => {
    const handler = (_e: IpcRendererEvent, marks: AttentionMarks) => listener(marks)
    ipcRenderer.on('attention:changed', handler)
    return () => ipcRenderer.removeListener('attention:changed', handler)
  },
  onSessionAnnouncements: (listener) => {
    const handler = (_e: IpcRendererEvent, changes: SessionAnnouncement[]) => listener(changes)
    ipcRenderer.on('attention:announce', handler)
    return () => ipcRenderer.removeListener('attention:announce', handler)
  },
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  saveAttachment: (data, mime) => ipcRenderer.invoke('attachment:save', data, mime),
  draftAttachments: (id) => ipcRenderer.invoke('draft-attachments:list', id),
  addDraftAttachment: (id, source) => ipcRenderer.invoke('draft-attachments:add', id, source),
  removeDraftAttachments: (id, files) => ipcRenderer.invoke('draft-attachments:remove', id, files),
  prepareDraftAttachment: (id, file) => ipcRenderer.invoke('draft-attachments:prepare', id, file),
  finishDraftSend: (id, files, sent) => ipcRenderer.invoke('draft-attachments:finish-send', id, files, sent),
  onDraftAttachmentsChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, id: string, closed: boolean) => cb(id, closed)
    ipcRenderer.on('draft-attachments:changed', listener)
    return () => ipcRenderer.removeListener('draft-attachments:changed', listener)
  },
  openChatImage: (address) => ipcRenderer.invoke('chat-image:open', address),
  chatImagePath: (image, source, readAt) => ipcRenderer.invoke('chat-image:path', image, source, readAt),
  grokImageNamed: (conversation, name) => ipcRenderer.invoke('chat-image:grok-named', conversation, name),
  chatEditorPath: (path, cwd) => ipcRenderer.invoke('file:chat-editor-path', path, cwd),
  projectPreviews: (folder) => ipcRenderer.invoke('preview:configurations', folder),
  pastConversations: (limit, fresh, vendors) => ipcRenderer.invoke('history:list', limit, fresh, vendors),
  recentAgentFolders: () => ipcRenderer.invoke('history:folders'),
  askPastConversations: (vendors, fresh) => ipcRenderer.invoke('history:ask', vendors, fresh),
  askPastConversationsThere: (fresh) => ipcRenderer.invoke('history:askThere', fresh),
  searchPastConversations: (word, vendors) => ipcRenderer.invoke('history:search', word, vendors),
  pastConversationDetails: (file, vendor) => ipcRenderer.invoke('history:details', file, vendor),
  deletePastConversation: (file, vendor) => ipcRenderer.invoke('history:delete', file, vendor),
  launchParent: (vendorSessionId) => ipcRenderer.invoke('history:launchParent', vendorSessionId),
  conversationGone: (vendor, conversationId, command) => ipcRenderer.invoke('history:gone', vendor, conversationId, command),
  conversationOpenElsewhere: (vendor, conversationId, folder) => ipcRenderer.invoke('history:openElsewhere', vendor, conversationId, folder),
  pastTranscript: (file, vendor) => ipcRenderer.invoke('history:transcript', file, vendor),
  agentChildTurns: (sessionId, agentId) => ipcRenderer.invoke('agent:child-turns', sessionId, agentId),
  pickFiles: () => ipcRenderer.invoke('dialog:pickFiles'),
  composerCommands: (vendor, cwd, sessionId) => ipcRenderer.invoke('composer:commands', vendor, cwd, sessionId),
  acpCommandNames: (sessionId) => ipcRenderer.invoke('composer:acp-command-names', sessionId),
  acpCopyConversation: (sessionId) => ipcRenderer.invoke('acp:copy-conversation', sessionId),
  composerFiles: (cwd) => ipcRenderer.invoke('composer:files', cwd),
  messageName: (vendorSessionId) => ipcRenderer.invoke('agent:messageName', vendorSessionId),
  watchChat: (sessionId, vendor, vendorSessionId, from, fromEnd) => ipcRenderer.invoke('chat:watch', sessionId, vendor, vendorSessionId, from ?? 0, fromEnd === true),
  unwatchChat: (sessionId) => ipcRenderer.send('chat:unwatch', sessionId),
  readOlderChat: (vendor, vendorSessionId, before) => ipcRenderer.invoke('chat:older', vendor, vendorSessionId, before),
  readChatPart: (vendor, vendorSessionId, at, newer) => ipcRenderer.invoke('chat:part', vendor, vendorSessionId, at, newer === true),
  exportChat: (sessionId, vendorSessionId) => ipcRenderer.invoke('chat:export', sessionId, vendorSessionId),
  findInChat: (sessionId, vendor, vendorSessionId, query, ranges) => ipcRenderer.invoke('chat:find', sessionId, vendor, vendorSessionId, query, ranges),
  outlineChat: (vendor, vendorSessionId) => ipcRenderer.invoke('chat:outline', vendor, vendorSessionId),
  glimpseChat: (vendor, vendorSessionId, turns) => ipcRenderer.invoke('chat:glimpse', vendor, vendorSessionId, turns),
  readConversation: (vendor, vendorSessionId) => ipcRenderer.invoke('chat:read', vendor, vendorSessionId),
  handoffSource: (sessionId) => ipcRenderer.invoke('chat:handoff-source', sessionId),
  readToolDetail: (vendor, vendorSessionId, toolIds) => ipcRenderer.invoke('chat:toolDetail', vendor, vendorSessionId, toolIds),
  onChatEntries: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, entries: ChatEntry[], reset: boolean, at: number, caughtUp?: boolean, before?: number) =>
      listener(id, entries, reset, at, caughtUp !== false, typeof before === 'number' ? before : undefined)
    ipcRenderer.on('chat:entries', handler)
    return () => ipcRenderer.removeListener('chat:entries', handler)
  },
  pendingApprovals: () => ipcRenderer.invoke('approval:pending'),
  lastAnswer: (sessionId) => ipcRenderer.invoke('session:lastAnswer', sessionId),
  answerApproval: (id, answer) => ipcRenderer.invoke('approval:answer', id, answer),
  releaseApprovals: (sessionId) => ipcRenderer.send('approval:release', sessionId),
  approvalAnswered: (sessionId) => ipcRenderer.send('agent:approval-answered', sessionId),
  statusHook: (sessionId, event) => ipcRenderer.send('agent:status-hook', sessionId, event),
  setChatsShown: (ids) => ipcRenderer.send('approval:chats', ids),
  onApprovalRequest: (listener) => {
    const handler = (_e: IpcRendererEvent, request: ApprovalRequest) => listener(request)
    ipcRenderer.on('approval:request', handler)
    return () => ipcRenderer.removeListener('approval:request', handler)
  },
  onApprovalCleared: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, sessionId: string) => listener(id, sessionId)
    ipcRenderer.on('approval:cleared', handler)
    return () => ipcRenderer.removeListener('approval:cleared', handler)
  },
  pendingSecrets: () => ipcRenderer.invoke('secret:pending'),
  answerSecret: (id, value) => ipcRenderer.invoke('secret:answer', id, value),
  onSecretRequest: (listener) => {
    const handler = (_e: IpcRendererEvent, request: SecretRequest) => listener(request)
    ipcRenderer.on('secret:request', handler)
    return () => ipcRenderer.removeListener('secret:request', handler)
  },
  onSecretCleared: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, sessionId: string) => listener(id, sessionId)
    ipcRenderer.on('secret:cleared', handler)
    return () => ipcRenderer.removeListener('secret:cleared', handler)
  },
  spawn: (req) => ipcRenderer.invoke('pty:spawn', req),
  adoptable: (sessionId) => ipcRenderer.invoke('host:adoptable', sessionId),
  agentEnded: (sessionId) => ipcRenderer.invoke('host:agent-ended', sessionId),
  keepOnlySessions: (sessionIds) => ipcRenderer.send('host:keep-only', sessionIds),
  terminalHistory: (sessionId, rows) => ipcRenderer.invoke('terminal:history', sessionId, rows),
  write: (sessionId, data) => ipcRenderer.send('pty:write', sessionId, data),
  resize: (sessionId, cols, rows) => ipcRenderer.send('pty:resize', sessionId, cols, rows),
  releaseTerminalView: (sessionId) => ipcRenderer.send('pty:release-view', sessionId),
  restoreTerminalView: (sessionId) => ipcRenderer.send('pty:restore-view', sessionId),
  kill: (sessionId, again) => ipcRenderer.send('pty:kill', sessionId, again),
  stopProcess: (sessionId, again) => ipcRenderer.invoke('pty:stop', sessionId, again),
  endProcess: (sessionId) => ipcRenderer.invoke('pty:end', sessionId),
  rewindClaudeFiles: (req) => ipcRenderer.invoke('claude:rewind-files', req),
  otherChanges: (conversation, messageId, paths) => ipcRenderer.invoke('claude:other-changes', conversation, messageId, paths),
  filesBefore: (sessionId) => ipcRenderer.invoke('files-before:of', sessionId),
  bringFilesBack: (id, over) => ipcRenderer.invoke('files-before:bring-back', id, over),
  dropFilesBefore: (sessionId) => ipcRenderer.invoke('files-before:drop', sessionId),
  onFilesBefore: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('files-before:changed', handler)
    return () => ipcRenderer.removeListener('files-before:changed', handler)
  },
  onData: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, data: string, again: boolean, size?: TerminalSize, earlier?: TerminalEarlier) => listener(id, data, again, size, earlier)
    ipcRenderer.on('pty:data', handler)
    return () => ipcRenderer.removeListener('pty:data', handler)
  },
  onKeysNotSent: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string) => listener(id)
    ipcRenderer.on('pty:keys-not-sent', handler)
    return () => ipcRenderer.removeListener('pty:keys-not-sent', handler)
  },
  onTerminalSize: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, size: TerminalSize) => listener(id, size)
    ipcRenderer.on('pty:size', handler)
    return () => ipcRenderer.removeListener('pty:size', handler)
  },
  onExit: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, code: number | null, error?: string, tail?: string) => listener(id, code, error, tail)
    ipcRenderer.on('pty:exit', handler)
    return () => ipcRenderer.removeListener('pty:exit', handler)
  },
  streamSend: (sessionId, text, attachments, source, onlyAtRest, whileOpening) => ipcRenderer.invoke('stream:send', sessionId, text, attachments, source, onlyAtRest, whileOpening),
  codexSideQuestion: (req) => ipcRenderer.invoke('codex:side-question', req),
  cancelCodexSideQuestion: (sessionId, id) => ipcRenderer.send('codex:side-question:cancel', sessionId, id),
  claudeSideQuestion: (req) => ipcRenderer.invoke('claude:side-question', req),
  acpSideQuestion: (req) => ipcRenderer.invoke('acp:side-question', req),
  enterPlan: (sessionId) => ipcRenderer.invoke('stream:enter-plan', sessionId),
  codexPlanMode: (sessionId, toggle) => ipcRenderer.invoke('codex:plan-mode', sessionId, toggle),
  codexFollowUps: (sessionId) => ipcRenderer.invoke('codex:follow-ups', sessionId),
  undoCodexTurn: (sessionId, turnId, unkeptToo) => ipcRenderer.invoke('codex:undo-turn', sessionId, turnId, unkeptToo),
  codexTurnDiff: (sessionId) => ipcRenderer.invoke('codex:turn-diff', sessionId),
  onCodexTurnDiff: (listener) => {
    const receive = (_e: IpcRendererEvent, sessionId: string) => listener(sessionId)
    ipcRenderer.on('codex:turn-diff-changed', receive)
    return () => ipcRenderer.removeListener('codex:turn-diff-changed', receive)
  },
  editCodexFollowUp: (sessionId, edit) => ipcRenderer.invoke('codex:follow-up-edit', sessionId, edit),
  onCodexFollowUps: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, id: string, entries: Parameters<typeof listener>[1]) => listener(id, entries)
    ipcRenderer.on('codex:follow-ups-changed', receive)
    return () => ipcRenderer.removeListener('codex:follow-ups-changed', receive)
  },
  codexGoal: (sessionId) => ipcRenderer.invoke('codex:goal', sessionId),
  codexSandbox: () => ipcRenderer.invoke('codex:sandbox'),
  onCodexSandbox: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, needs: Parameters<typeof listener>[0]) => listener(needs)
    ipcRenderer.on('codex:sandbox-changed', receive)
    return () => ipcRenderer.removeListener('codex:sandbox-changed', receive)
  },
  setUpCodexSandbox: (sessionId, mode) => ipcRenderer.send('codex:set-up-sandbox', sessionId, mode),
  reopenForCodexSandbox: (sessionId) => ipcRenderer.invoke('codex:reopen-for-sandbox', sessionId),
  codexStartAgainFirst: (sessionId) => ipcRenderer.invoke('codex:start-again-first', sessionId),
  codexOpenAgain: (sessionId) => ipcRenderer.send('codex:open-again', sessionId),
  codexTakeBackWaiting: (sessionId) => ipcRenderer.invoke('codex:take-back-waiting', sessionId),
  trustCodexHooks: (sessionId, ids) => ipcRenderer.invoke('codex:trust-hooks', sessionId, ids),
  changeCodexGoal: (sessionId, change) => ipcRenderer.invoke('codex:goal-change', sessionId, change),
  onCodexGoal: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, id: string, goal: Parameters<typeof listener>[1]) => listener(id, goal)
    ipcRenderer.on('codex:goal-changed', receive)
    return () => ipcRenderer.removeListener('codex:goal-changed', receive)
  },
  codexReview: (sessionId, scope) => ipcRenderer.invoke('codex:review', sessionId, scope),
  streamInterrupt: (sessionId) => ipcRenderer.invoke('stream:interrupt', sessionId),
  streamTasks: (sessionId) => ipcRenderer.invoke('stream:tasks', sessionId),
  streamTaskOutput: (sessionId, taskId) => ipcRenderer.invoke('stream:task-output', sessionId, taskId),
  streamStopTask: (sessionId, taskId) => ipcRenderer.invoke('stream:stop-task', sessionId, taskId),
  streamLiveOutput: (sessionId, toolId) => ipcRenderer.invoke('stream:live-output', sessionId, toolId),
  streamBackgroundTask: (sessionId, toolUseId) => ipcRenderer.invoke('stream:background-task', sessionId, toolUseId),
  onStreamTasks: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, tasks: ClaudeTask[]) => listener(id, tasks)
    ipcRenderer.on('stream:tasks', handler)
    return () => ipcRenderer.removeListener('stream:tasks', handler)
  },
  streamSetOptions: (sessionId, change) => ipcRenderer.invoke('stream:set-options', sessionId, change),
  streamShowThoughts: (sessionId, show) => ipcRenderer.send('stream:show-thoughts', sessionId, show),
  codexSetTurnOptions: (sessionId, overrides) => ipcRenderer.invoke('codex:set-turn-options', sessionId, overrides),
  acpSetOptions: (sessionId, change) => ipcRenderer.invoke('acp:set-options', sessionId, change),
  onStreamEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, event: ClaudeStreamEvent) => listener(id, event)
    ipcRenderer.on('stream:event', handler)
    return () => ipcRenderer.removeListener('stream:event', handler)
  },
  onQuietSessions: (listener) => {
    const handler = (_e: IpcRendererEvent, quiet: [string, number][]) => listener(quiet)
    ipcRenderer.on('agent:quiet', handler)
    return () => ipcRenderer.removeListener('agent:quiet', handler)
  },
  onAgentStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionId: string, status: SessionStatus, source: StatusSource, awaitResult?: boolean, end?: TurnEnd, resetsAt?: number) => listener(sessionId, status, source, awaitResult, end, resetsAt)
    ipcRenderer.on('agent:status', handler)
    return () => ipcRenderer.removeListener('agent:status', handler)
  },
  onAgentEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, event: AgentEvent) => listener(event)
    ipcRenderer.on('agent:event', handler)
    return () => ipcRenderer.removeListener('agent:event', handler)
  },
  onAgentChildDescribed: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionId: string, agentId: string, description: string) => listener(sessionId, agentId, description)
    ipcRenderer.on('agent:child-described', handler)
    return () => ipcRenderer.removeListener('agent:child-described', handler)
  },
  notify: (note) => ipcRenderer.send('notify:show', note),
  notificationHealth: () => ipcRenderer.invoke('notify:health'),
  testNotification: () => ipcRenderer.invoke('notify:test'),
  openNotificationSettings: () => ipcRenderer.send('notify:settings'),
  requestMissed: () => ipcRenderer.invoke('notify:request-missed'),
  onRequestMissed: (listener) => {
    const handler = (_e: unknown, missed: boolean) => listener(missed)
    ipcRenderer.on('notify:request-missed', handler)
    return () => ipcRenderer.removeListener('notify:request-missed', handler)
  },
  playNotificationSound: (sound, volume) => ipcRenderer.send('notify:sound', sound, volume),
  setBadge: (count, overlay, description) => ipcRenderer.send('badge:set', count, overlay, description),
  onFoldAsked: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('app:fold', handler)
    return () => ipcRenderer.removeListener('app:fold', handler)
  },
  folded: (view, stay) => ipcRenderer.send('app:folded', view, stay),
  foldedView: () => ipcRenderer.invoke('app:folded-view'),
  pendingNotificationClick: () => ipcRenderer.invoke('notify:pending'),
  onNotificationClick: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, highlight?: boolean, find?: import('../shared/api').HistoryFind) => listener(id, highlight, find)
    ipcRenderer.on('notify:clicked', handler)
    return () => ipcRenderer.removeListener('notify:clicked', handler)
  },
  onVendorSession: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, vendorSessionId: string) => listener(id, vendorSessionId)
    ipcRenderer.on('agent:vendor-session', handler)
    return () => ipcRenderer.removeListener('agent:vendor-session', handler)
  },
  onAgentInfo: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, info: AgentInfo) => listener(id, info)
    ipcRenderer.on('agent:info', handler)
    return () => ipcRenderer.removeListener('agent:info', handler)
  },
  readCodexInfo: (vendorSessionId, sessionId) => ipcRenderer.invoke('agent:codex-info', vendorSessionId, sessionId),
  readAgentInfo: (sessionId) => ipcRenderer.invoke('agent:info-now', sessionId),
  onCliRequest: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, sessionId: string, request: WindowCliRequest) => listener(id, sessionId, request)
    ipcRenderer.on('cli:request', handler)
    return () => ipcRenderer.removeListener('cli:request', handler)
  },
  answerCli: (id, reply) => ipcRenderer.send('cli:reply', id, reply),
  claudeNames: () => ipcRenderer.invoke('claude:names'),
  claudeAiTitle: (vendorSessionId) => ipcRenderer.invoke('claude:aiTitle', vendorSessionId),
  codexNames: () => ipcRenderer.invoke('codex:names'),
  onCodexNames: (listener) => {
    const handler = (_e: IpcRendererEvent, names: [string, string][]) => listener(names)
    ipcRenderer.on('codex:names', handler)
    return () => ipcRenderer.removeListener('codex:names', handler)
  },
  onClaudeNames: (listener) => {
    const handler = (_e: IpcRendererEvent, names: ClaudeNames) => listener(names)
    ipcRenderer.on('claude:names', handler)
    return () => ipcRenderer.removeListener('claude:names', handler)
  },
}

contextBridge.exposeInMainWorld('oyakata', api)
