// The part of the bridge (see index.ts) that is about bots, items and scheduled tasks.

import { ipcRenderer } from 'electron'
import type { Item } from '@oyakata/core'
import type { BotsApi } from '../shared/api'

export const botsApi: BotsApi = {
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
  scheduleHereAsks: () => ipcRenderer.invoke('schedule-here:list'),
  answerScheduleHere: (id, yes) => ipcRenderer.invoke('schedule-here:answer', id, yes),
  onScheduleHereChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('schedule-here:changed', handler)
    return () => ipcRenderer.removeListener('schedule-here:changed', handler)
  },
  scheduledTasks: () => ipcRenderer.invoke('scheduled:list'),
  items: () => ipcRenderer.invoke('items:list'),
  answerItem: (n, answer, askedAt) => ipcRenderer.invoke('items:answer', n, answer, askedAt),
  itemAnswerSent: (n, sent) => ipcRenderer.send('items:answer-sent', n, sent),
  itemSeen: (n, closedAt) => ipcRenderer.send('items:seen', n, closedAt),
  takeItem: (n) => ipcRenderer.invoke('items:take', n),
  linkItemSession: (n, sessionId) => ipcRenderer.invoke('items:link-session', n, sessionId),
  addItem: (title, goal, after) => ipcRenderer.invoke('items:add', title, goal, after),
  editItem: (n, title, goal) => ipcRenderer.invoke('items:edit', n, title, goal),
  setItemAfter: (n, after) => ipcRenderer.invoke('items:after', n, after),
  cancelItem: (n, anyway) => ipcRenderer.invoke('items:cancel', n, anyway),
  reopenItem: (n) => ipcRenderer.invoke('items:reopen', n),
  leaveItemForLater: (n) => ipcRenderer.invoke('items:later', n),
  itemNotDoneBy: (n, urls) => ipcRenderer.invoke('items:not-done-by', n, urls),
  itemsMergedFound: (found) => ipcRenderer.send('items:merged-found', found),
  finishItem: (n, anyway) => ipcRenderer.invoke('items:done', n, anyway),
  dismissItem: (n) => ipcRenderer.invoke('items:dismiss', n),
  assignItem: (n, to, anyway) => ipcRenderer.invoke('items:assign', n, to, anyway),
  onItemsChanged: (listener) => {
    const handler = (_e: unknown, items: Item[]) => listener(items)
    ipcRenderer.on('items:changed', handler)
    return () => ipcRenderer.removeListener('items:changed', handler)
  },
  scheduledTaskTrust: (task) => ipcRenderer.invoke('scheduled:trust', task),
  saveScheduledTask: (task, editing) => ipcRenderer.invoke('scheduled:save', task, editing),
  removeScheduledTask: (id) => ipcRenderer.invoke('scheduled:remove', id),
  runScheduledTaskNow: (id) => ipcRenderer.invoke('scheduled:run-now', id),
  waitingTaskPrompts: () => ipcRenderer.invoke('scheduled:waiting'),
  cancelWaitingTaskPrompt: (taskId) => ipcRenderer.invoke('scheduled:cancel-waiting', taskId),
  onWaitingTaskPromptsChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('scheduled:waiting-changed', handler)
    return () => ipcRenderer.removeListener('scheduled:waiting-changed', handler)
  },
  onScheduledChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('scheduled:changed', handler)
    return () => ipcRenderer.removeListener('scheduled:changed', handler)
  },
  bots: () => ipcRenderer.invoke('bots:list'),
  hasBotMemoryHistory: (id) => ipcRenderer.invoke('bots:has-memory-history', id),
  botMemoryHistory: (id) => ipcRenderer.invoke('bots:memory-history', id),
  restoreBotMemory: (id, at, preview, current) => ipcRenderer.invoke('bots:restore-memory', id, at, preview, current),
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
}
