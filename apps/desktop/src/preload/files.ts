// The part of the bridge (see index.ts) that is about files and folders, and their previews.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { FarDownload, FilesApi } from '../shared/api'

export const filesApi: FilesApi = {
  setFileEdits: (dirty, saving, paths) => ipcRenderer.send('editor:dirty', dirty, saving, paths),
  imagePreview: (path) => ipcRenderer.invoke('attachment:preview', path),
  openFile: (path, cwd, how, at) => ipcRenderer.invoke('file:open', path, cwd, how, at),
  sessionPdfUrl: (path, cwd) => ipcRenderer.invoke('file:pdf', path, cwd),
  openMedia: (path, cwd) => ipcRenderer.invoke('media:open', path, cwd),
  closeMedia: (url) => ipcRenderer.send('media:close', url),
  editors: () => ipcRenderer.invoke('editors:list'),
  imageFile: (path, cwd) => ipcRenderer.invoke('file:image', path, cwd),
  imagePeek: (path, cwd) => ipcRenderer.invoke('file:image-peek', path, cwd),
  missingFolders: (folders) => ipcRenderer.invoke('folder:missing', folders),
  folderEntries: (folder, sub) => ipcRenderer.invoke('files:list', folder, sub),
  copyIntoFolder: (folder, sub, sources) => ipcRenderer.invoke('files:copyIn', folder, sub, sources),
  readyDragOut: (path) => ipcRenderer.send('files:readyDragOut', path),
  dragFileOut: (path) => ipcRenderer.invoke('files:dragOut', path),
  folderStatus: (folder) => ipcRenderer.invoke('files:status', folder),
  replyImage: (path, cwd) => ipcRenderer.invoke('files:reply-image', path, cwd),
  sentImage: (path, cwd) => ipcRenderer.invoke('files:sent-image', path, cwd),
  documentImage: (document, ref) => ipcRenderer.invoke('files:document-image', document, ref),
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
  readImageFile: (path, known) => ipcRenderer.invoke('files:read-image', path, known),
  readOutsideImage: (path) => ipcRenderer.invoke('files:read-outside-image', path),
  readOutsideText: (path, cwd, known, seen) => ipcRenderer.invoke('files:read-outside-text', path, cwd, known, seen),
  fileConflict: (path) => ipcRenderer.invoke('files:conflict', path),
  fileEditorDiff: (path) => ipcRenderer.invoke('files:editor-diff', path),
  fileEditorBlame: (path) => ipcRenderer.invoke('files:editor-blame', path),
  createFolderEntry: (folder, sub, name, directory) => ipcRenderer.invoke('files:create-entry', folder, sub, name, directory),
  renameFolderEntry: (folder, path, name) => ipcRenderer.invoke('files:rename-entry', folder, path, name),
  deleteFarEntry: (folder, path) => ipcRenderer.invoke('files:delete-far-entry', folder, path),
  downloadFar: (place) => ipcRenderer.invoke('files:download', place),
  farDownloads: () => ipcRenderer.invoke('files:downloads'),
  onFarDownloads: (cb) => {
    const listener = (_e: IpcRendererEvent, rows: FarDownload[]) => cb(rows)
    ipcRenderer.on('files:downloads-changed', listener)
    return () => ipcRenderer.removeListener('files:downloads-changed', listener)
  },
  actOnFarDownload: (id, action) => ipcRenderer.invoke('files:download-action', id, action),
  trashFolderEntry: (folder, path) => ipcRenderer.invoke('files:trash-entry', folder, path),
  searchFolderText: (folder, sub, query) => ipcRenderer.invoke('files:find-text', folder, sub, query),
  findSymbol: (path, word, kind, id) => ipcRenderer.invoke('files:find-symbol', path, word, kind, id),
  stopFindSymbol: (id) => ipcRenderer.send('files:find-symbol-stop', id),
  writeTextFile: (path, text, expected, bom, anew) => ipcRenderer.invoke('files:write', path, text, expected, bom, anew === true),
  watchFolder: (folder) => ipcRenderer.invoke('files:watch', folder),
  unwatchFolder: (folder) => ipcRenderer.send('files:unwatch', folder),
  onFolderChanged: (listener) => {
    const handler = (_e: IpcRendererEvent, folder: string) => listener(folder)
    ipcRenderer.on('files:changed', handler)
    return () => ipcRenderer.removeListener('files:changed', handler)
  },
  onFolderSettled: (listener) => {
    const handler = (_e: IpcRendererEvent, folder: string) => listener(folder)
    ipcRenderer.on('files:settled', handler)
    return () => ipcRenderer.removeListener('files:settled', handler)
  },
  fileExists: (path, cwd) => ipcRenderer.invoke('file:exists', path, cwd),
  appOfLink: (url) => ipcRenderer.invoke('app-link:app', url),
  openAppLink: (url) => ipcRenderer.invoke('app-link:open', url),
  isFolder: (path) => ipcRenderer.invoke('file:is-folder', path),
  findFileContents: (folder, query, look) => ipcRenderer.invoke('files:find-contents', folder, query, look),
}
