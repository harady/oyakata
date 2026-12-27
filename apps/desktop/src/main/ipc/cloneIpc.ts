import type { IpcMain } from 'electron'
import { cloneThere } from '../farClone'
import { isFar } from '../farFiles'
import { cloneRepository, type CloneProgress, type RunningClone } from '../gitClone.ts'
import { startClone } from '../gitCloneStart'

/** One clone at a time for a window: asked for again, it is refused until the first ends. */
const running = new Map<number, RunningClone>()

/** Whether a repository is being cloned: it goes on with its window closed. */
export const cloning = (): boolean => running.size > 0

export function registerCloneIpc(ipcMain: IpcMain): void {
  ipcMain.handle('git:clone', async (e, address: unknown, parent: unknown) => {
    const window = e.sender.id
    if (running.has(window)) return { ok: false, error: 'A clone is running already.' }
    const tell = (p: CloneProgress) => { if (!e.sender.isDestroyed()) e.sender.send('git:clone-progress', p) }
    const clone = isFar(parent) ? cloneThere(address, parent, tell) : cloneRepository(address, parent, tell, startClone)
    running.set(window, clone)
    try {
      return await clone.done
    } finally {
      running.delete(window)
    }
  })
  ipcMain.handle('git:clone-cancel', (e) => { running.get(e.sender.id)?.cancel() })
}
