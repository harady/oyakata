// The part of the bridge (see index.ts) that is about the browser tabs.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BrowserAccessRequest } from '@oyakata/core'
import type { BrowserApi, BrowserDownload, BrowserShortcut } from '../shared/api'
import type { PageSignIn } from '../shared/api/browser'

export const browserApi: BrowserApi = {
  copyPageImage: (webContentsId) => ipcRenderer.invoke('browser:copy-page-image', webContentsId),
  picturePagePart: (webContentsId, rect) => ipcRenderer.invoke('browser:picture-part', webContentsId, rect),
  picturePage: (webContentsId, size) => ipcRenderer.invoke('browser:picture-page', webContentsId, size),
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
  onBrowserLeaving: (cb) => {
    const listener = (_e: IpcRendererEvent, guestId: number, byPerson: boolean) => cb(guestId, byPerson)
    ipcRenderer.on('browser:leaving', listener)
    return () => ipcRenderer.removeListener('browser:leaving', listener)
  },
  leaveBrowserPage: (guestId, again) => ipcRenderer.invoke('browser:leave-page', guestId, again),
  onBrowserSignIn: (cb) => {
    const listener = (_e: IpcRendererEvent, guestId: number, ask: PageSignIn | null) => cb(guestId, ask)
    ipcRenderer.on('browser:sign-in', listener)
    return () => ipcRenderer.removeListener('browser:sign-in', listener)
  },
  answerBrowserSignIn: (guestId, id, username, password) => ipcRenderer.send('browser:sign-in-answer', guestId, id, username, password),
  browserPagesWithDrafts: (guestIds) => ipcRenderer.invoke('browser:pages-with-drafts', guestIds),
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
  browserPageInUse: (guestId) => ipcRenderer.invoke('browser:in-use', guestId),
  pdfReadingPlace: (guestId) => ipcRenderer.invoke('browser:pdf-view', guestId),
  clearBrowserSiteData: (guestId, origin, cookies) => ipcRenderer.invoke('browser:clear-site-data', guestId, origin, cookies),
  clearBrowserStorage: (range, types) => ipcRenderer.invoke('browser:clear-storage', range, types),
  forgetComputer: (id) => ipcRenderer.invoke('browser:forget-computer', id),
  forgetBrowserProfile: (profile) => ipcRenderer.invoke('browser:forget-profile', profile),
  pendingBrowserAccess: () => ipcRenderer.invoke('browser-access:pending'),
  answerBrowserAccess: (id, answer) => ipcRenderer.invoke('browser-access:answer', id, answer),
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
}
