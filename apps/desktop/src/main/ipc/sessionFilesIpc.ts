// Files a session names, picks or is given, and the images of a chat: looked at, opened, copied and saved.
import { app, BrowserWindow, dialog, type IpcMain, type SaveDialogOptions } from 'electron'
import type { Stats } from 'node:fs'
import { copyFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { editingFile } from '../editedFiles'
import { saveAttachment } from '../attachments'
import { chatImageFile, chatImagePath, grokImageNamed } from '../chatImages'
import { findFileContentsIn, folderFiles } from '../folderSearch'
import { farAll, farFindContents, farImage, farNamed, isFar } from '../farFiles'
import { imagePreview } from '../imagePreview'
import { localImage } from '../readFiles'
import { editorById, editorPosition, editorUrl, installedEditors } from '../editors'
import { openFolderThere } from '../openFolderThere'
import { copyFileToClipboard } from '../fileClipboard'
import { chatEditorPath, localFileRunsWhenOpened, sessionPdfUrl } from '../files'
import { hiddenWindow } from '../mainContext'
import { appOfLink, openAppLink, openLocalPath, openUrl, revealPath } from '../outsideApp'
import { isTestRun } from '../hiddenRun'
import { isFullPath, sessionPath } from '../pathChecks'
import { imagePeek } from '../imagePeek'
import { copyToClipboard } from '../windowManager'
import { sameFolder } from '../worktrees'

export function registerSessionFilesIpc(ipcMain: IpcMain): void {
  ipcMain.on('clipboard:write', (_e, text: unknown) => {
    if (typeof text === 'string') copyToClipboard(text)
  })
  // A file itself, to paste in the file manager (a test run leaves the clipboard as it is).
  ipcMain.handle('clipboard:file', async (_e, path: unknown) => {
    const r = await copyFileToClipboard(path, hiddenWindow)
    if (r.ok) return ''
    return r.reason === 'not-a-file' ? 'Only a file can be copied, not a folder.' : r.reason === 'unsupported' ? 'Copying a file needs wl-copy or xclip.' : 'The file could not be put on the clipboard.'
  })
  // A copy of a file, saved where the person picks (a test run names the place by OYAKATA_SAVE_COPY_TO, as no one is there to pick).
  ipcMain.handle('file:save-copy', async (e, path: unknown, cwd: unknown) => {
    const full = sessionPath(path, cwd)
    if (!full) return 'No file'
    try {
      if (!(await stat(full)).isFile()) return 'Only a file can be saved, not a folder.'
    } catch {
      return 'The file is not there'
    }
    const saveFirst = 'Save your changes before saving a copy.'
    if (editingFile(full)) return saveFirst
    let to = isTestRun() ? process.env.OYAKATA_SAVE_COPY_TO : undefined
    if (!to) {
      const window = BrowserWindow.fromWebContents(e.sender)
      // Ask once, in the native save dialog. Linux needs the explicit overwrite option.
      const options: SaveDialogOptions = {
        defaultPath: join(app.getPath('downloads'), basename(full)),
        properties: ['showOverwriteConfirmation'],
      }
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (picked.canceled || !picked.filePath) return ''
      to = picked.filePath
    }
    // Either file may have been edited in another window while the dialog was open.
    if (editingFile(full)) return saveFirst
    if (sameFolder(full, to)) return ''
    if (editingFile(to)) return 'The destination has unsaved changes. Save them or choose another name.'
    try {
      await copyFile(full, to)
      return ''
    } catch {
      return 'The file could not be saved there.'
    }
  })
  ipcMain.handle('attachment:save', (_e, data: unknown, mime: unknown) => saveAttachment(app.getPath('userData'), data, mime))
  // One the person picked may be on another computer: the dialog went there already.
  const picked = new Set<string>()
  ipcMain.handle('attachment:preview', (_e, path: unknown) => (typeof path === 'string' && picked.has(path) ? imagePreview(path) : localImage(path)))
  // A link in a chat that another app opens: the page names the app and asks before the second call.
  ipcMain.handle('app-link:app', (_e, url: unknown) => appOfLink(url))
  ipcMain.handle('app-link:open', (_e, url: unknown) => openAppLink(url))
  // Whether a file a terminal names is there, so only real files get a link. Folders do not count.
  ipcMain.handle('file:exists', async (_e, path: unknown, cwd: unknown) => {
    if (isFar(cwd)) return (await farNamed(path, cwd)) !== null
    const full = sessionPath(path, cwd)
    if (!full) return false
    try {
      // Not the waiting kind: a slow disk must not stop the app.
      return (await stat(full)).isFile()
    } catch {
      return false
    }
  })
  ipcMain.handle('file:is-folder', async (_e, path: unknown) => isFullPath(path) && stat(path).then((found) => found.isDirectory(), () => false))
  // An image the chat names, to show in the app: a data URL, or null when it is not there,
  // not an image the app shows, or too large (it is then opened as any other file).
  ipcMain.handle('file:image', (_e, path: unknown, cwd: unknown) => {
    if (isFar(path) || isFar(cwd)) return farImage(path, cwd)
    const full = sessionPath(path, cwd)
    return full ? localImage(full) : null
  })
  // A small picture of an image the chat names, for a hover; only inside the session's folder (see imagePeek).
  ipcMain.handle('file:image-peek', (_e, path: unknown, cwd: unknown) => imagePeek(sessionPath(path, cwd), cwd))
  // An image a Grok Build reply names (`images/<name>`), as its address; null when its conversation holds none of that name.
  ipcMain.handle('chat-image:grok-named', (_e, conversation: unknown, name: unknown) =>
    typeof conversation === 'string' && typeof name === 'string' ? grokImageNamed(conversation, name) : null,
  )
  // An image of the chat dragged into a message box: the file to name in the message (see chatImagePath).
  ipcMain.handle('chat-image:path', (_e, image: unknown, source: unknown, readAt: unknown) => chatImagePath(image, source, readAt))
  // An image a tool gave, in the program the system picks (to save it, edit it, zoom in).
  ipcMain.handle('chat-image:open', async (_e, address: unknown) => {
    const file = chatImageFile(address)
    return file ? openLocalPath(file, { path: file, how: 'opened' }) : 'Not an image of the chat'
  })
  // The code editors installed here, to open a file or a session's folder in.
  ipcMain.handle('editors:list', () => installedEditors(hiddenWindow).map(({ id, label }) => ({ id, label })))
  ipcMain.handle('file:pdf', (_e, path: unknown, cwd: unknown) => sessionPdfUrl(sessionPath(path, cwd)))
  ipcMain.handle('file:chat-editor-path', (_e, path: unknown, cwd: unknown) => (isFar(path) || isFar(cwd) ? farNamed(path, cwd) : chatEditorPath(sessionPath(path, cwd), cwd)))
  // Opens a file a session names (a file the chat lists, a link in a terminal) in the app the
  // system has for it. A file that would run when opened (a program, a script, a shortcut) is
  // only shown in its folder: a link in a program's output must never start a program.
  // Returns why it could not, or '' when it did.
  ipcMain.handle('file:open', async (_e, path: unknown, cwd: unknown, how: unknown, at: unknown) => {
    if (isFar(path)) return openFolderThere(path, how, at)
    const full = sessionPath(path, cwd)
    if (!full) return 'No file'
    let found: Stats
    try {
      found = await stat(full)
    } catch {
      return 'The file is not there'
    }
    // An editor: `editor` is VS Code, `editor:<id>` one of the others (see editors.ts).
    const editor = how === 'editor' ? editorById('vscode') : typeof how === 'string' && how.startsWith('editor:') ? editorById(how.slice(7)) : undefined
    if (how === 'reveal' || editor) {
      if (!editor) {
        revealPath(full)
        return ''
      }
      const place = found.isFile() ? editorPosition(at) : undefined
      return openUrl(editorUrl(editor, full, place), { path: full, how: `opened in ${editor.label}${place ? ` at ${place.line}${place.column ? `:${place.column}` : ''}` : ''}` }).then(
        () => '',
        () => `${editor.label} could not be opened`,
      )
    }
    // A program on macOS is a folder, which starts when opened.
    const onlyShow = found.isFile() ? localFileRunsWhenOpened(full, found.mode) : process.platform === 'darwin' && /\.app$/i.test(full)
    if (onlyShow) {
      revealPath(full)
      return ''
    }
    return openLocalPath(full, { path: full, how: 'opened' })
  })
  ipcMain.handle('dialog:pickFiles', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return []
    const result = await dialog.showOpenDialog(w, { properties: ['openFile', 'multiSelections'] })
    if (result.canceled) return []
    for (const path of result.filePaths) picked.add(path)
    return result.filePaths
  })
  ipcMain.handle('composer:files', (_e, cwd: unknown) => (isFar(cwd) ? farAll(cwd) : typeof cwd === 'string' ? folderFiles(cwd) : []))
  ipcMain.handle('files:find-contents', (e, folder: unknown, query: unknown, look: unknown) => (isFar(folder) ? farFindContents(e.sender.id, folder, query, look) : findFileContentsIn(e.sender.id, folder, query, look)))
}
