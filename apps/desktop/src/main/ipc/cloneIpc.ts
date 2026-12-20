import type { IpcMain } from 'electron'
import { cloneRepository, type RunningClone } from '../gitClone.ts'
import { startGit } from '../gitCloneStart'

/** One clone at a time for a window: asked for again, it is refused until the first ends. */
const running = new Map<number, RunningClone>()

export function registerCloneIpc(ipcMain: IpcMain): void {
  ipcMain.handle('git:clone', async (e, address: unknown, parent: unknown) => {
    const window = e.sender.id
    if (running.has(window)) return { ok: false, error: 'A clone is running already.' }
    const clone = cloneRepository(address, parent, (p) => { if (!e.sender.isDestroyed()) e.sender.send('git:clone-progress', p) }, startGit)
    running.set(window, clone)
    try {
      return await clone.done
    } finally {
      running.delete(window)
    }
  })
  ipcMain.handle('git:clone-cancel', (e) => { running.get(e.sender.id)?.cancel() })
}
