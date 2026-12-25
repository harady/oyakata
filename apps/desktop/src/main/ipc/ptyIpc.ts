import type { IpcMain } from 'electron'
import { chatKind } from '../sessionKind'
import { earlyKeys } from '../earlyKeysHeld'
import { reconnecting } from '../machineBack'
import { appWindows, exitedSessions, ptys, starting, terminalSizes, terminalWindows, viewers, windowOf } from '../mainContext'
import { notePersonKeys } from '../personStopped'

/** What the terminals' ipc needs of index.ts: stopping a session, and letting a hidden worktree's terminals sleep. */
export interface PtyIpcDeps {
  hiddenWindow: boolean
  killSession: (sessionId: string, again: boolean) => void
  stopSession: (sessionId: string, again: boolean) => Promise<boolean>
  endSession: (sessionId: string) => Promise<boolean>
  sleepHiddenWorktree: (sessionId: string, path: string) => string[]
}

export function registerPtyIpc(ipcMain: IpcMain, { hiddenWindow, killSession, stopSession, endSession, sleepHiddenWorktree }: PtyIpcDeps): void {
  ipcMain.on('pty:release-view', (e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const pages = viewers.get(sessionId)
    if (pages?.has(e.sender.id)) pages.set(e.sender.id, 'parked')
  })
  ipcMain.on('pty:restore-view', (e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const pages = viewers.get(sessionId)
    if (pages?.get(e.sender.id) !== 'parked') return
    pages.set(e.sender.id, 'replay')
    if (!ptys.get(sessionId)?.replay(true)) {
      // An exit and its last output may already be on the way to the page.
      pages.set(e.sender.id, 'live')
      e.sender.send('pty:data', sessionId, '', true)
    }
  })
  ipcMain.on('pty:write', (_e, sessionId: string, data: string) => {
    // A stream-mode session takes lines only from the app itself, never keys from the page.
    if (chatKind(sessionId) !== null) return
    if (typeof data === 'string') notePersonKeys(sessionId, data)
    if (typeof data !== 'string' || earlyKeys.follows(sessionId, data)) return
    const p = ptys.get(sessionId)
    if (p) p.write(data)
    // Not connected to it yet: kept until it is. One that has ended has nothing to wait for.
    else if (!exitedSessions.has(sessionId) || starting.has(sessionId) || reconnecting(sessionId)) earlyKeys.keep(sessionId, data)
  })
  // Windows drawing a terminal at different sizes: the last to say (the one in front) sets it,
  // and the size it has already is not set again (a terminal set to its size redraws).
  ipcMain.on('pty:resize', (e, sessionId: string, cols: number, rows: number) => {
    const detached = terminalWindows.get(sessionId)
    if (detached && detached.opener !== e.sender.id) return
    const size = { cols: Math.max(cols, 2), rows: Math.max(rows, 2) }
    const before = terminalSizes.get(sessionId)
    if ((before?.cols === size.cols && before.rows === size.rows) || !ptys.has(sessionId)) return
    terminalSizes.set(sessionId, size)
    // The other pages drawing it, told before anything it prints at that size reaches them.
    for (const pageId of viewers.get(sessionId)?.keys() ?? []) {
      const w = pageId === e.sender.id ? undefined : appWindows.get(pageId)?.win
      if (w && !w.isDestroyed()) w.webContents.send('pty:size', sessionId, size)
    }
    // A test run keeps each size set (globalThis.oyakataTestTerminalSizes).
    if (hiddenWindow) {
      const test = globalThis as { oyakataTestTerminalSizes?: Record<string, string[]> }
      test.oyakataTestTerminalSizes = { ...test.oyakataTestTerminalSizes, [sessionId]: [...(test.oyakataTestTerminalSizes?.[sessionId] ?? []), `${size.cols}x${size.rows}`] }
    }
    try {
      ptys.get(sessionId)?.resize(size.cols, size.rows)
    } catch {
      // The process may have exited between the resize and this call.
    }
  })
  ipcMain.handle('pty:detached-terminals', () => [...terminalWindows.keys()])
  ipcMain.handle('pty:sleep-worktree', (e, sessionId: unknown, path: unknown) =>
    windowOf(e.sender) && typeof sessionId === 'string' && typeof path === 'string' ? sleepHiddenWorktree(sessionId, path) : [])
  ipcMain.on('pty:kill', (_e, sessionId: string, again?: unknown) => killSession(sessionId, again === true))
  // Stopped, and the process waited for: its folder is let go of (Windows will not delete a folder in use).
  ipcMain.handle('pty:stop', (_e, sessionId: string, again?: unknown) => stopSession(sessionId, again === true))
  ipcMain.handle('pty:end', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? endSession(sessionId) : false))
}
