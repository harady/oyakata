// A file of the file list dragged with the mouse, handed to the system as the file it is: the file
// manager and other programs take a copy of it (the drag allows no move).

import { app, nativeImage, type IpcMain, type NativeImage, type WebContents } from 'electron'
import { isNetworkPath } from '@oyakata/core'
import { hiddenWindow } from './mainContext'
import { fileInSession } from './readFiles'

interface Ready {
  path: string
  /** Its picture under the pointer; null when it is no file of a session's folder on this computer. */
  icon: Promise<NativeImage | null>
}

/** A plain square, for a file the system has no icon of: macOS drags nothing without a picture. */
const plainIcon = () => nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, 0xb0), { width: 32, height: 32 })

async function iconOf(path: unknown): Promise<NativeImage | null> {
  if (typeof path !== 'string' || isNetworkPath(path) || !(await fileInSession(path))) return null
  const icon = await app.getFileIcon(path, { size: 'normal' }).catch(() => null)
  return icon && !icon.isEmpty() ? icon : plainIcon()
}

export function registerDragOut(ipc: IpcMain): void {
  // Looked at as the button goes down: a drag that starts late, after the button is let go, would drop at once.
  const ready = new WeakMap<WebContents, Ready>()
  const readyFor = (page: WebContents, path: string): Ready => {
    const before = ready.get(page)
    if (before?.path === path) return before
    const now = { path, icon: iconOf(path).catch(() => null) }
    ready.set(page, now)
    return now
  }
  ipc.on('files:readyDragOut', ({ sender }, path: string) => {
    ready.delete(sender)
    readyFor(sender, path)
  })
  // Whether the system was handed it: the page forgets a drag it was not, which it hears no end of.
  ipc.handle('files:dragOut', async ({ sender }, path: unknown): Promise<boolean> => {
    if (typeof path !== 'string') return false
    const icon = await readyFor(sender, path).icon
    ready.delete(sender)
    if (!icon || sender.isDestroyed()) return false
    // A test run never takes hold of the computer's mouse.
    if (hiddenWindow) {
      ;((globalThis as { oyakataTestDraggedOut?: string[] }).oyakataTestDraggedOut ??= []).push(path)
      return true
    }
    sender.startDrag({ file: path, icon })
    return true
  })
}
