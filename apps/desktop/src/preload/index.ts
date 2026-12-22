import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { StatePatch, Item, AgentInfo, ApprovalRequest, SecretRequest, BrowserAccessRequest, AttentionMarks, ChatEntry, ClaudeNames, WindowCliRequest, SessionStatus, VendorUsage, ClaudeStreamEvent, ClaudeTask } from '@oyakata/core'
import type { AgentEvent, BrowserDownload, BrowserShortcut, KeepAwakeStatus, OyakataApi, RelayStatus, SessionAnnouncement, StatusSource, TerminalSize, UpdateStatus } from '../shared/api'

const api: OyakataApi = {
  platform: process.platform,
  testRun: process.env.OYAKATA_HIDDEN === '1',
  // Tests set OYAKATA_LANGUAGE=en so they read the same words on any system.
  languageOverride: process.env.OYAKATA_LANGUAGE ?? '',
  appInfo: () => ipcRenderer.invoke('app:info'),
  telemetryBlock: () => ipcRenderer.invoke('telemetry:block'),
  countFeature: (feature) => ipcRenderer.send('telemetry:feature', feature),
  projectTools: (folder) => ipcRenderer.invoke('project:tools', folder),
  instructionFiles: (folder) => ipcRenderer.invoke('project:instructions', folder),
  createInstructionFile: (folder, name) => ipcRenderer.invoke('project:instructions-create', folder, name),
  mcpList: (folder) => ipcRenderer.invoke('mcp:list', folder),
  mcpAdd: (folder, request) => ipcRenderer.invoke('mcp:add', folder, request),
  mcpRemove: (folder, name, scope) => ipcRenderer.invoke('mcp:remove', folder, name, scope),
  mcpLogin: (folder, name) => ipcRenderer.invoke('mcp:login', folder, name),
  mcpLogout: (folder, name) => ipcRenderer.invoke('mcp:logout', folder, name),
  mcpSwitch: (folder, name, enabled) => ipcRenderer.invoke('mcp:switch', folder, name, enabled),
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
  answerQuit: (answer) => ipcRenderer.send('app:quit-answer', answer),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  setUpdateMode: (mode) => ipcRenderer.send('update:mode', mode),
  setUpdateFolder: (folder) => ipcRenderer.send('update:folder', folder),
  setInstallUpdatesOnQuit: (on) => ipcRenderer.send('update:installOnQuit', on),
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
  sessionResources: () => ipcRenderer.invoke('session:resources'),
  restartSessionHost: () => ipcRenderer.invoke('host:restart'),
  onHostRestarted: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[], working: string[]) => listener(sessionIds, working)
    ipcRenderer.on('host:restarted', handler)
    return () => ipcRenderer.removeListener('host:restarted', handler)
  },
  mobileOpen: (open) => ipcRenderer.invoke('mobile:open', open),
  phoneActs: () => ipcRenderer.invoke('phone:acts'),
  phoneActDone: (n, ok, why) => ipcRenderer.send('phone:act-done', n, ok, why),
  phoneMessageNotSent: (sessionId) => ipcRenderer.send('phone:message-not-sent', sessionId),
  onPhoneActsWaiting: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('phone:acts-waiting', handler)
    return () => ipcRenderer.removeListener('phone:acts-waiting', handler)
  },
  scheduledStarts: () => ipcRenderer.invoke('scheduled:starts'),
  scheduledStarted: (n, result) => ipcRenderer.send('scheduled:started', n, result),
  onScheduledExpired: (listener) => {
    const handler = (_e: unknown, n: unknown) => {
      if (typeof n === 'number') listener(n)
    }
    ipcRenderer.on('scheduled:expired', handler)
    return () => ipcRenderer.removeListener('scheduled:expired', handler)
  },
  onScheduledWaiting: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('scheduled:waiting', handler)
    return () => ipcRenderer.removeListener('scheduled:waiting', handler)
  },
  scheduledTasks: () => ipcRenderer.invoke('scheduled:list'),
  items: () => ipcRenderer.invoke('items:list'),
  answerItem: (n, answer, askedAt) => ipcRenderer.invoke('items:answer', n, answer, askedAt),
  itemAnswerSent: (n, sent) => ipcRenderer.send('items:answer-sent', n, sent),
  itemSeen: (n, closedAt) => ipcRenderer.send('items:seen', n, closedAt),
  takeItem: (n) => ipcRenderer.invoke('items:take', n),
  dismissItem: (n) => ipcRenderer.invoke('items:dismiss', n),
  assignItem: (n, to, anyway) => ipcRenderer.invoke('items:assign', n, to, anyway),
  onItemsChanged: (listener) => {
    const handler = (_e: unknown, items: Item[]) => listener(items)
    ipcRenderer.on('items:changed', handler)
    return () => ipcRenderer.removeListener('items:changed', handler)
  },
  saveScheduledTask: (task, editing) => ipcRenderer.invoke('scheduled:save', task, editing),
  removeScheduledTask: (id) => ipcRenderer.invoke('scheduled:remove', id),
  runScheduledTaskNow: (id) => ipcRenderer.invoke('scheduled:run-now', id),
  onScheduledChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('scheduled:changed', handler)
    return () => ipcRenderer.removeListener('scheduled:changed', handler)
  },
  bots: () => ipcRenderer.invoke('bots:list'),
  createBot: (draft) => ipcRenderer.invoke('bots:create', draft),
  updateBot: (id, change) => ipcRenderer.invoke('bots:update', id, change),
  newBotConversation: (id) => ipcRenderer.invoke('bots:new-conversation', id),
  removeBot: (id) => ipcRenderer.invoke('bots:remove', id),
  botWakes: () => ipcRenderer.invoke('bots:wakes'),
  botWorkInUse: (sessionId) => ipcRenderer.invoke('bots:work-in-use', sessionId),
  allowMoreWakes: (id) => ipcRenderer.invoke('bots:allow-more', id),
  botFailureSeen: (id, at) => ipcRenderer.send('bots:failure-seen', id, at),
  lookFailureSeen: (id, at) => ipcRenderer.send('bots:look-failure-seen', id, at),
  botFailureResume: (id, at) => ipcRenderer.invoke('bots:failure-resume', id, at),
  onBotsChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('bots:changed', handler)
    return () => ipcRenderer.removeListener('bots:changed', handler)
  },
  mobileStatus: () => ipcRenderer.invoke('mobile:status'),
  tailscaleState: () => ipcRenderer.invoke('mobile:tailscale'),
  tailscaleServe: (on) => ipcRenderer.invoke('mobile:serve', on),
  mobilePair: () => ipcRenderer.invoke('mobile:pair'),
  mobileDevices: () => ipcRenderer.invoke('mobile:devices'),
  removeMobileDevice: (id) => ipcRenderer.invoke('mobile:remove-device', id),
  renameMobileDevice: (id, name) => ipcRenderer.invoke('mobile:rename-device', id, name),
  onMobileDevices: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('mobile:devices-changed', handler)
    return () => ipcRenderer.removeListener('mobile:devices-changed', handler)
  },
  relayStatus: () => ipcRenderer.invoke('relay:status'),
  relayUse: (on) => ipcRenderer.invoke('relay:use', on),
  onRelayStatus: (listener) => {
    const handler = (_e: unknown, status: RelayStatus) => listener(status)
    ipcRenderer.on('relay:status', handler)
    return () => ipcRenderer.removeListener('relay:status', handler)
  },
  detachedTerminalIds: () => ipcRenderer.invoke('pty:detached-terminals'),
  onDetachedTerminalIds: (listener) => {
    const handler = (_e: IpcRendererEvent, ids: string[]) => listener(ids)
    ipcRenderer.on('pty:detached-terminals', handler)
    return () => ipcRenderer.removeListener('pty:detached-terminals', handler)
  },
  sleepWorktree: (sessionId, path) => ipcRenderer.invoke('pty:sleep-worktree', sessionId, path),
  onWorktreeSlept: (listener) => {
    const handler = (_e: IpcRendererEvent, ids: string[]) => listener(ids)
    ipcRenderer.on('pty:worktree-slept', handler)
    return () => ipcRenderer.removeListener('pty:worktree-slept', handler)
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
  showSessionInWindow: (workbenchId, sessionId, highlight) => ipcRenderer.send('window:show-session', workbenchId, sessionId, highlight),
  onConversationHistoryMove: (listener) => {
    const handler = (_e: IpcRendererEvent, step: -1 | 1) => listener(step)
    ipcRenderer.on('window:conversation-history', handler)
    return () => ipcRenderer.removeListener('window:conversation-history', handler)
  },
  onOwnedTerminals: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionIds: string[]) => listener(sessionIds)
    ipcRenderer.on('pty:owns', handler)
    return () => ipcRenderer.removeListener('pty:owns', handler)
  },
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  cloneRepository: (address, parent) => ipcRenderer.invoke('git:clone', address, parent),
  cancelClone: () => ipcRenderer.invoke('git:clone-cancel'),
  onCloneProgress: (listener) => {
    const handler = (_e: IpcRendererEvent, progress: { step: string; percent: number | null }) => listener(progress)
    ipcRenderer.on('git:clone-progress', handler)
    return () => ipcRenderer.removeListener('git:clone-progress', handler)
  },
  createScratchFolder: () => ipcRenderer.invoke('scratch:create'),
  agentMissing: (vendor, command, refresh) => ipcRenderer.invoke('agent:missing', vendor, command, refresh === true),
  checkAgent: (vendor, command, force, cwd, light, account) => ipcRenderer.invoke('agent:check', vendor, command, force === true, cwd, light === true, account),
  agentUpdate: (vendor) => ipcRenderer.invoke('agent:update', vendor),
  homeFolder: () => ipcRenderer.invoke('agent:home-folder'),
  defaultPermission: (vendor, cwd, account) => ipcRenderer.invoke('agent:default-permission', vendor, cwd, account),
  findAgents: (commands, force) => ipcRenderer.invoke('agent:find', commands, force === true),
  hasWindowsWslShell: () => ipcRenderer.invoke('shell:wsl-available'),
  findGitBash: () => ipcRenderer.invoke('shell:git-bash-path'),
  readUsage: (commands, force, refreshAgy, accounts, hidden) => ipcRenderer.invoke('usage:read', commands, force === true, refreshAgy === true, accounts, hidden),
  openUsageBreakdown: () => ipcRenderer.send('usage:breakdown-open'),
  closeUsageBreakdown: () => ipcRenderer.send('usage:breakdown-close'),
  usageBreakdown: (from) => ipcRenderer.invoke('usage:breakdown', from),
  onUsage: (listener) => {
    const handler = (_e: IpcRendererEvent, list: VendorUsage[]) => listener(list)
    ipcRenderer.on('usage:changed', handler)
    return () => ipcRenderer.removeListener('usage:changed', handler)
  },
  setTheme: (theme) => ipcRenderer.send('theme:set', theme),
  menuAction: (action) => ipcRenderer.send('menu:action', action),
  setLanguage: (language) => ipcRenderer.send('language:set', language),
  copyText: (text) => ipcRenderer.send('clipboard:write', text),
  copyFile: (path) => ipcRenderer.invoke('clipboard:file', path),
  saveCopy: (path, cwd) => ipcRenderer.invoke('file:save-copy', path, cwd),
  workingAtStart: () => ipcRenderer.invoke('working:atStart'),
  goOnTurn: (sessionId: string, shown: boolean, since?: number) => ipcRenderer.invoke('go-on:turn', sessionId, shown, since),
  startTurn: (sessionId: string, since: number) => ipcRenderer.invoke('start:turn', sessionId, since),
  pageStorageChanged: () => ipcRenderer.send('page-storage:changed'),
  setFileEdits: (dirty, saving) => ipcRenderer.send('editor:dirty', dirty, saving),
  setShownSessions: (ids) => ipcRenderer.send('attention:shown', ids),
  notePrompt: (id, source) => ipcRenderer.send('attention:prompt', id, source),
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
  picturePagePart: (webContentsId, rect) => ipcRenderer.invoke('browser:picture-part', webContentsId, rect),
  picturePage: (webContentsId, size) => ipcRenderer.invoke('browser:picture-page', webContentsId, size),
  imagePreview: (path) => ipcRenderer.invoke('attachment:preview', path),
  openFile: (path, cwd, how, at) => ipcRenderer.invoke('file:open', path, cwd, how, at),
  sessionPdfUrl: (path, cwd) => ipcRenderer.invoke('file:pdf', path, cwd),
  openMedia: (path, cwd) => ipcRenderer.invoke('media:open', path, cwd),
  closeMedia: (url) => ipcRenderer.send('media:close', url),
  openChatImage: (address) => ipcRenderer.invoke('chat-image:open', address),
  chatImagePath: (image, source, readAt) => ipcRenderer.invoke('chat-image:path', image, source, readAt),
  grokImageNamed: (conversation, name) => ipcRenderer.invoke('chat-image:grok-named', conversation, name),
  editors: () => ipcRenderer.invoke('editors:list'),
  imageFile: (path, cwd) => ipcRenderer.invoke('file:image', path, cwd),
  imagePeek: (path, cwd) => ipcRenderer.invoke('file:image-peek', path, cwd),
  chatEditorPath: (path, cwd) => ipcRenderer.invoke('file:chat-editor-path', path, cwd),
  repositoryRoot: (folder) => ipcRenderer.invoke('worktree:root', folder),
  repoSetup: (root) => ipcRenderer.invoke('worktree:repo-setup', root),
  allowRepoSetup: (root, hash) => ipcRenderer.invoke('worktree:allow-repo-setup', root, hash),
  projectPreviews: (folder) => ipcRenderer.invoke('preview:configurations', folder),
  createWorktree: (folder, options) => ipcRenderer.invoke('worktree:create', folder, options),
  worktreeStartingPoints: (folder) => ipcRenderer.invoke('worktree:from', folder),
  onBrowserOpen: (cb) => {
    const listener = (_e: unknown, url: string) => cb(url)
    ipcRenderer.on('browser:open', listener)
    return () => ipcRenderer.removeListener('browser:open', listener)
  },
  onBrowserShortcut: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, guestId: number, action: BrowserShortcut) => cb(guestId, action)
    ipcRenderer.on('browser:shortcut', listener)
    return () => ipcRenderer.removeListener('browser:shortcut', listener)
  },
  onBrowserAudible: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, guestId: number, audible: boolean) => cb(guestId, audible)
    ipcRenderer.on('browser:audible', listener)
    return () => ipcRenderer.removeListener('browser:audible', listener)
  },
  setBrowserShortcutKeys: (choices) => ipcRenderer.send('browser:shortcut-keys', choices),
  onBrowserReopen: (cb) => {
    const listener = () => cb()
    ipcRenderer.on('browser:reopen', listener)
    return () => ipcRenderer.removeListener('browser:reopen', listener)
  },
  browserDownloads: (guestId) => ipcRenderer.invoke('browser:downloads', guestId),
  onBrowserDownloads: (cb) => {
    const listener = (_e: IpcRendererEvent, guestId: number, rows: BrowserDownload[]) => cb(guestId, rows)
    ipcRenderer.on('browser:downloads-changed', listener)
    return () => ipcRenderer.removeListener('browser:downloads-changed', listener)
  },
  actOnBrowserDownload: (guestId, id, action) => ipcRenderer.invoke('browser:download-action', guestId, id, action),
  idleBrowserPosition: (guestId, url) => ipcRenderer.invoke('browser:idle-position', guestId, url),
  pdfReadingPlace: (guestId) => ipcRenderer.invoke('browser:pdf-view', guestId),
  clearBrowserSiteData: (guestId, origin, cookies) => ipcRenderer.invoke('browser:clear-site-data', guestId, origin, cookies),
  clearBrowserStorage: (range, types) => ipcRenderer.invoke('browser:clear-storage', range, types),
  forgetBrowserProfile: (profile) => ipcRenderer.invoke('browser:forget-profile', profile),
  worktreePullRequest: (folder, text) => ipcRenderer.invoke('worktree:pull-request', folder, text),
  pastConversations: (limit, fresh, vendors) => ipcRenderer.invoke('history:list', limit, fresh, vendors),
  recentAgentFolders: () => ipcRenderer.invoke('history:folders'),
  searchPastConversations: (word, vendors) => ipcRenderer.invoke('history:search', word, vendors),
  pastConversationDetails: (file, vendor) => ipcRenderer.invoke('history:details', file, vendor),
  deletePastConversation: (file, vendor) => ipcRenderer.invoke('history:delete', file, vendor),
  launchParent: (vendorSessionId) => ipcRenderer.invoke('history:launchParent', vendorSessionId),
  conversationGone: (vendor, conversationId, command) => ipcRenderer.invoke('history:gone', vendor, conversationId, command),
  pastTranscript: (file, vendor) => ipcRenderer.invoke('history:transcript', file, vendor),
  agentChildTurns: (sessionId, agentId) => ipcRenderer.invoke('agent:child-turns', sessionId, agentId),
  worktreeState: (root, path, branch) => ipcRenderer.invoke('worktree:state', root, path, branch),
  worktreeLinks: (root, path, branch) => ipcRenderer.invoke('worktree:links', root, path, branch),
  archivedWorktreeCandidates: () => ipcRenderer.invoke('worktree:cleanup-preview'),
  cleanArchivedWorktree: (id, head, days) => ipcRenderer.invoke('worktree:cleanup', id, head, days),
  archivedWorktreeReport: (days) => ipcRenderer.invoke('worktree:cleanup-report', days),
  worktreeHasChanges: (root, path) => ipcRenderer.invoke('worktree:has-changes', root, path),
  listWorktrees: (folder) => ipcRenderer.invoke('worktree:list', folder),
  worktreeOf: (folder) => ipcRenderer.invoke('worktree:of', folder),
  workLocationPlan: (sessionId, target) => ipcRenderer.invoke('work-location:plan', sessionId, target),
  changeWorkLocation: (sessionId, target, revision) => ipcRenderer.invoke('work-location:change', sessionId, target, revision),
  gitMissing: () => ipcRenderer.invoke('git:missing'),
  gitHead: (folder) => ipcRenderer.invoke('folder:head', folder),
  missingFolders: (folders) => ipcRenderer.invoke('folder:missing', folders),
  repositoriesInside: (folders) => ipcRenderer.invoke('changes:repositories', folders),
  branchChanges: (folder, scope, comparison) => ipcRenderer.invoke('changes:list', folder, scope, comparison),
  comparisonBranches: (folder) => ipcRenderer.invoke('changes:branches', folder),
  checkoutBranches: (folder) => ipcRenderer.invoke('changes:checkout-branches', folder),
  switchBranch: (folder, name, create, working, confirmed) => ipcRenderer.invoke('changes:switch', folder, name, create, working, confirmed),
  comparisonCommits: (folder) => ipcRenderer.invoke('changes:commits', folder),
  changesPublishState: (folder, dialog) => ipcRenderer.invoke('changes:publish-state', folder, dialog),
  confirmHistoryChange: (folder, change, message) => ipcRenderer.invoke('changes:confirm-history', folder, change, message),
  previewChangesRepository: (folder, revision) => ipcRenderer.invoke('changes:preview-repository', folder, revision),
  publishChangesRepository: (folder, revision, draft) => ipcRenderer.invoke('changes:publish-repository', folder, revision, draft),
  githubRepositoryOf: (folder) => ipcRenderer.invoke('changes:github-repository', folder),
  commitStagedChanges: (folder, revision, message) => ipcRenderer.invoke('changes:commit', folder, revision, message),
  pushChangesBranch: (folder, revision) => ipcRenderer.invoke('changes:push', folder, revision),
  pullChangesBranch: (folder, revision) => ipcRenderer.invoke('changes:pull', folder, revision),
  previewChangesPullRequest: (folder, revision) => ipcRenderer.invoke('changes:preview-pr', folder, revision),
  publishChangesPullRequest: (folder, revision, draft) => ipcRenderer.invoke('changes:create-pr', folder, revision, draft),
  draftChangesText: (folder, revision, kind, sessionId, base) => ipcRenderer.invoke('changes:draft-text', folder, revision, kind, sessionId, base),
  discardChangeFile: (folder, path, untracked) => ipcRenderer.invoke('changes:discard', folder, path, untracked),
  gitOperation: (folder) => ipcRenderer.invoke('changes:operation', folder),
  continueGitOperation: (folder, kind, token) => ipcRenderer.invoke('changes:continue', folder, kind, token),
  abortGitOperation: (folder, kind, token) => ipcRenderer.invoke('changes:abort', folder, kind, token),
  stageChangeFile: (folder, stage, path, oldPath) => ipcRenderer.invoke('changes:stage', folder, stage, path, oldPath),
  stageDiffHunk: (folder, scope, path, revision, hunk) => ipcRenderer.invoke('changes:stage-hunk', folder, scope, path, revision, hunk),
  folderEntries: (folder, sub) => ipcRenderer.invoke('files:list', folder, sub),
  copyIntoFolder: (folder, sub, sources) => ipcRenderer.invoke('files:copyIn', folder, sub, sources),
  folderStatus: (folder) => ipcRenderer.invoke('files:status', folder),
  documentImage: (document, ref) => ipcRenderer.invoke('files:document-image', document, ref),
  openChangePreviews: (folder, group, path, oldPath, scope, comparison, known) =>
    ipcRenderer.invoke('html-preview:open-change', folder, group, path, oldPath, scope, comparison, known),
  openHtmlPreview: (path) => ipcRenderer.invoke('html-preview:open', path),
  saveHtmlFigure: (document, title) => ipcRenderer.invoke('html-preview:save-figure', document, title),
  closeHtmlPreview: (token) => ipcRenderer.send('html-preview:close', token),
  onHtmlPreviewChanged: (listener) => {
    const handler = (_e: IpcRendererEvent, token: string) => listener(token)
    ipcRenderer.on('html-preview:changed', handler)
    return () => ipcRenderer.removeListener('html-preview:changed', handler)
  },
  addDocumentImage: (document, source) => ipcRenderer.invoke('files:add-image', document, source),
  readTextFile: (path) => ipcRenderer.invoke('files:read', path),
  fileEditorDiff: (path) => ipcRenderer.invoke('files:editor-diff', path),
  fileEditorBlame: (path) => ipcRenderer.invoke('files:editor-blame', path),
  createFolderEntry: (folder, sub, name, directory) => ipcRenderer.invoke('files:create-entry', folder, sub, name, directory),
  renameFolderEntry: (folder, path, name) => ipcRenderer.invoke('files:rename-entry', folder, path, name),
  trashFolderEntry: (folder, path) => ipcRenderer.invoke('files:trash-entry', folder, path),
  searchFolderText: (folder, sub, query) => ipcRenderer.invoke('files:find-text', folder, sub, query),
  changeFilePath: (folder, path) => ipcRenderer.invoke('files:change-path', folder, path),
  writeTextFile: (path, text, expected, bom, anew) => ipcRenderer.invoke('files:write', path, text, expected, bom, anew === true),
  watchFolder: (folder) => ipcRenderer.invoke('files:watch', folder),
  unwatchFolder: (folder) => ipcRenderer.send('files:unwatch', folder),
  onFolderChanged: (listener) => {
    const handler = (_e: IpcRendererEvent, folder: string) => listener(folder)
    ipcRenderer.on('files:changed', handler)
    return () => ipcRenderer.removeListener('files:changed', handler)
  },
  changeImages: (folder, group, path, oldPath, scope, comparison) => ipcRenderer.invoke('changes:images', folder, group, path, oldPath, scope, comparison),
  changeConflict: (folder, path) => ipcRenderer.invoke('changes:conflict', folder, path),
  changeDiff: (folder, group, path, oldPath, scope, comparison, context) => ipcRenderer.invoke('changes:diff', folder, group, path, oldPath, scope, comparison, context),
  pullRequests: (roots, links) => ipcRenderer.invoke('pr:list', roots, links),
  checkPullRequestToTie: (root, text) => ipcRenderer.invoke('pr:tie-check', root, text),
  pullRequestChecks: (items) => ipcRenderer.invoke('pr:checks', items),
  listPullRequestReviewComments: (root, number) => ipcRenderer.invoke('pr:review-comments', root, number),
  pullRequestReviewActor: (root, number) => ipcRenderer.invoke('pr:review-actor', root, number),
  writePullRequestReviewComment: (root, number, request) => ipcRenderer.invoke('pr:review-write', root, number, request),
  pullRequestActivity: (root, number) => ipcRenderer.invoke('pr:activity', root, number),
  pullRequestParts: (root, number, part) => ipcRenderer.invoke('pr:parts', root, number, part),
  changePullRequestState: (root, branch, confirmedUrl, state) => ipcRenderer.invoke('pr:state', root, branch, confirmedUrl, state),
  pullRequestMergeView: (root, branch, confirmedUrl) => ipcRenderer.invoke('pr:merge-view', root, branch, confirmedUrl),
  mergePullRequest: (root, branch, confirmedUrl, method, head) => ipcRenderer.invoke('pr:merge', root, branch, confirmedUrl, method, head),
  autoMergePullRequest: (root, branch, confirmedUrl, method, head) => ipcRenderer.invoke('pr:auto-merge', root, branch, confirmedUrl, method, head),
  pullRequestReviewers: (root, branch, confirmedUrl) => ipcRenderer.invoke('pr:reviewers', root, branch, confirmedUrl),
  requestPullRequestReviewers: (root, branch, confirmedUrl, logins) => ipcRenderer.invoke('pr:request-reviewers', root, branch, confirmedUrl, logins),
  githubIssues: (folder) => ipcRenderer.invoke('github:issues', folder),
  githubReferences: (folder) => ipcRenderer.invoke('github:references', folder),
  projectPullRequests: (folder, again) => ipcRenderer.invoke('github:pull-requests', folder, again),
  githubBudget: () => ipcRenderer.invoke('github:budget'),
  pullRequestCheckLog: (root, number, link) => ipcRenderer.invoke('pr:check-log', root, number, link),
  fixChecksText: (root, number) => ipcRenderer.invoke('pr:fix-checks', root, number),
  openPullRequest: (root, branch) => ipcRenderer.invoke('pr:open', root, branch),
  removeWorktree: (root, path, branch, options) => ipcRenderer.invoke('worktree:remove', root, path, branch, options),
  makeWorktreeAgain: (root, path, branch) => ipcRenderer.invoke('worktree:again', root, path, branch),
  fileExists: (path, cwd) => ipcRenderer.invoke('file:exists', path, cwd),
  pickFiles: () => ipcRenderer.invoke('dialog:pickFiles'),
  composerCommands: (vendor, cwd, sessionId) => ipcRenderer.invoke('composer:commands', vendor, cwd, sessionId),
  acpCommandNames: (sessionId) => ipcRenderer.invoke('composer:acp-command-names', sessionId),
  acpCopyConversation: (sessionId) => ipcRenderer.invoke('acp:copy-conversation', sessionId),
  composerFiles: (cwd) => ipcRenderer.invoke('composer:files', cwd),
  findFileContents: (folder, query) => ipcRenderer.invoke('files:find-contents', folder, query),
  messageName: (vendorSessionId) => ipcRenderer.invoke('agent:messageName', vendorSessionId),
  watchChat: (sessionId, vendor, vendorSessionId, from, fromEnd) => ipcRenderer.invoke('chat:watch', sessionId, vendor, vendorSessionId, from ?? 0, fromEnd === true),
  unwatchChat: (sessionId) => ipcRenderer.send('chat:unwatch', sessionId),
  readOlderChat: (vendor, vendorSessionId, before) => ipcRenderer.invoke('chat:older', vendor, vendorSessionId, before),
  readChatPart: (vendor, vendorSessionId, at, newer) => ipcRenderer.invoke('chat:part', vendor, vendorSessionId, at, newer === true),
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
  pendingBrowserAccess: () => ipcRenderer.invoke('browser-access:pending'),
  answerBrowserAccess: (id, allow) => ipcRenderer.invoke('browser-access:answer', id, allow),
  onBrowserAccessRequest: (listener) => {
    const handler = (_e: IpcRendererEvent, request: BrowserAccessRequest) => listener(request)
    ipcRenderer.on('browser-access:request', handler)
    return () => ipcRenderer.removeListener('browser-access:request', handler)
  },
  onBrowserAccessCleared: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, sessionId: string) => listener(id, sessionId)
    ipcRenderer.on('browser-access:cleared', handler)
    return () => ipcRenderer.removeListener('browser-access:cleared', handler)
  },
  onAgentBrowserOpen: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, sessionId: string, url: string) => listener(id, sessionId, url)
    ipcRenderer.on('agentbrowser:open', handler)
    return () => ipcRenderer.removeListener('agentbrowser:open', handler)
  },
  answerAgentBrowserOpen: (id, guestId) => ipcRenderer.send('agentbrowser:opened', id, guestId),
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
  rewindClaudeFiles: (req) => ipcRenderer.invoke('claude:rewind-files', req),
  onData: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, data: string, again: boolean, size?: TerminalSize) => listener(id, data, again, size)
    ipcRenderer.on('pty:data', handler)
    return () => ipcRenderer.removeListener('pty:data', handler)
  },
  onTerminalSize: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, size: TerminalSize) => listener(id, size)
    ipcRenderer.on('pty:size', handler)
    return () => ipcRenderer.removeListener('pty:size', handler)
  },
  onExit: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, code: number, error?: string, tail?: string) => listener(id, code, error, tail)
    ipcRenderer.on('pty:exit', handler)
    return () => ipcRenderer.removeListener('pty:exit', handler)
  },
  streamSend: (sessionId, text, attachments, source) => ipcRenderer.invoke('stream:send', sessionId, text, attachments, source),
  codexSideQuestion: (req) => ipcRenderer.invoke('codex:side-question', req),
  cancelCodexSideQuestion: (sessionId, id) => ipcRenderer.send('codex:side-question:cancel', sessionId, id),
  claudeSideQuestion: (req) => ipcRenderer.invoke('claude:side-question', req),
  acpSideQuestion: (req) => ipcRenderer.invoke('acp:side-question', req),
  codexPlanMode: (sessionId, toggle) => ipcRenderer.invoke('codex:plan-mode', sessionId, toggle),
  codexFollowUps: (sessionId) => ipcRenderer.invoke('codex:follow-ups', sessionId),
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
  changeCodexGoal: (sessionId, change) => ipcRenderer.invoke('codex:goal-change', sessionId, change),
  onCodexGoal: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, id: string, goal: Parameters<typeof listener>[1]) => listener(id, goal)
    ipcRenderer.on('codex:goal-changed', receive)
    return () => ipcRenderer.removeListener('codex:goal-changed', receive)
  },
  codexReview: (sessionId, branch) => ipcRenderer.invoke('codex:review', sessionId, branch),
  streamInterrupt: (sessionId) => ipcRenderer.invoke('stream:interrupt', sessionId),
  streamTasks: (sessionId) => ipcRenderer.invoke('stream:tasks', sessionId),
  streamTaskOutput: (sessionId, taskId) => ipcRenderer.invoke('stream:task-output', sessionId, taskId),
  streamStopTask: (sessionId, taskId) => ipcRenderer.invoke('stream:stop-task', sessionId, taskId),
  onStreamTasks: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, tasks: ClaudeTask[]) => listener(id, tasks)
    ipcRenderer.on('stream:tasks', handler)
    return () => ipcRenderer.removeListener('stream:tasks', handler)
  },
  streamSetOptions: (sessionId, change) => ipcRenderer.invoke('stream:set-options', sessionId, change),
  codexSetTurnOptions: (sessionId, overrides) => ipcRenderer.invoke('codex:set-turn-options', sessionId, overrides),
  acpSetOptions: (sessionId, change) => ipcRenderer.invoke('acp:set-options', sessionId, change),
  onStreamEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, event: ClaudeStreamEvent) => listener(id, event)
    ipcRenderer.on('stream:event', handler)
    return () => ipcRenderer.removeListener('stream:event', handler)
  },
  onAgentStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, sessionId: string, status: SessionStatus, source: StatusSource, awaitResult?: boolean) => listener(sessionId, status, source, awaitResult)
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
  playNotificationSound: (sound, volume) => ipcRenderer.send('notify:sound', sound, volume),
  setBadge: (count, overlay, description) => ipcRenderer.send('badge:set', count, overlay, description),
  onFoldAsked: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('app:fold', handler)
    return () => ipcRenderer.removeListener('app:fold', handler)
  },
  folded: (view) => ipcRenderer.send('app:folded', view),
  foldedView: () => ipcRenderer.invoke('app:folded-view'),
  pendingNotificationClick: () => ipcRenderer.invoke('notify:pending'),
  onNotificationClick: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string, highlight?: boolean) => listener(id, highlight)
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
