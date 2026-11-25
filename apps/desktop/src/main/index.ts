import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IPty } from 'node-pty'
import * as pty from 'node-pty'
import { claudeHookSettings, quoteShellArg } from '@oyakata/core'
import type { AgentEvent, SpawnRequest } from '../shared/api'
import { stopAllCodexWatches, stopWatchingCodexSession, watchCodexSession } from './codexSessions'
import { startHookServer, type HookServer } from './hookServer'

const ptys = new Map<string, IPty>()
let mainWindow: BrowserWindow | null = null
let hookServer: HookServer | null = null

// Development and test hooks:
//   OYAKATA_USER_DATA    use a separate data folder (keeps tests away from your real state)
//   OYAKATA_SCREENSHOT   save a PNG of the window a few seconds after load, then quit
//   OYAKATA_SCREENSHOT_CLICK  before the screenshot, click the button with this exact label
if (process.env.OYAKATA_USER_DATA) app.setPath('userData', process.env.OYAKATA_USER_DATA)

function statePath(): string {
  return join(app.getPath('userData'), 'state.json')
}

/** Starts the vendor CLI inside the user's shell, so PATH and shims resolve as in a terminal. */
function shellFor(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    const args = ['-NoLogo']
    if (command) args.push('-NoExit', '-Command', command)
    return { file: 'powershell.exe', args }
  }
  const sh = process.env.SHELL || '/bin/bash'
  return command ? { file: sh, args: ['-l', '-c', `${command}; exec ${sh} -l`] } : { file: sh, args: ['-l'] }
}

/** Per-session settings files for agent hooks. Recreated on every launch. */
function hooksDir(): string {
  return join(app.getPath('userData'), 'session-hooks')
}

function hookSettingsPath(sessionId: string): string {
  return join(hooksDir(), `${sessionId.replace(/[^\w-]/g, '_')}.json`)
}

/**
 * Adds status hooks to a vendor command. For Claude Code this writes a
 * settings file for this session only and passes it with `--settings`, so the
 * user's own settings files are never touched.
 */
function withStatusHooks(req: SpawnRequest): string {
  if (req.vendor !== 'claude' || !req.command || !hookServer) return req.command
  const file = hookSettingsPath(req.sessionId)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(claudeHookSettings(hookServer.endpointFor(req.sessionId)), null, 2), 'utf8')
  return `${req.command} --settings ${quoteShellArg(file, process.platform)}`
}

function removeHookSettings(sessionId: string): void {
  rmSync(hookSettingsPath(sessionId), { force: true })
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
}

function registerIpc(): void {
  ipcMain.handle('state:load', () => {
    try {
      return existsSync(statePath()) ? JSON.parse(readFileSync(statePath(), 'utf8')) : null
    } catch {
      return null
    }
  })

  ipcMain.handle('state:save', (_e, state: unknown) => {
    const file = statePath()
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, file)
  })

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle('pty:spawn', (_e, req: SpawnRequest) => {
    if (ptys.has(req.sessionId)) return { ok: true }
    const cwd = existsSync(req.cwd) ? req.cwd : homedir()
    const { file, args } = shellFor(withStatusHooks(req))
    try {
      const p = pty.spawn(file, args, {
        name: 'xterm-256color',
        cols: Math.max(req.cols, 2),
        rows: Math.max(req.rows, 2),
        cwd,
        env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
      })
      ptys.set(req.sessionId, p)
      p.onData((data) => send('pty:data', req.sessionId, data))
      if (req.vendor === 'codex' && req.findVendorSession) {
        watchCodexSession(
          req.sessionId,
          { cwd, startedAt: Date.now(), taken: req.takenVendorSessionIds ?? [] },
          (vendorSessionId) => send('agent:vendor-session', req.sessionId, vendorSessionId),
        )
      }
      p.onExit(({ exitCode }) => {
        // A restart may already have replaced this process; only clean up our own.
        if (ptys.get(req.sessionId) !== p) return
        ptys.delete(req.sessionId)
        removeHookSettings(req.sessionId)
        stopWatchingCodexSession(req.sessionId)
        send('pty:exit', req.sessionId, exitCode)
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.on('pty:write', (_e, sessionId: string, data: string) => ptys.get(sessionId)?.write(data))
  ipcMain.on('pty:resize', (_e, sessionId: string, cols: number, rows: number) => {
    try {
      ptys.get(sessionId)?.resize(Math.max(cols, 2), Math.max(rows, 2))
    } catch {
      // The process may have exited between the resize and this call.
    }
  })
  ipcMain.on('pty:kill', (_e, sessionId: string) => {
    ptys.get(sessionId)?.kill()
    ptys.delete(sessionId)
    removeHookSettings(sessionId)
    stopWatchingCodexSession(sessionId)
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: 'Oyakata',
    backgroundColor: '#faf7f2',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
    },
  })

  // Open links from terminals in the user's browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  const shotPath = process.env.OYAKATA_SCREENSHOT
  if (shotPath) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const label = process.env.OYAKATA_SCREENSHOT_CLICK
        if (label) {
          await mainWindow?.webContents.executeJavaScript(
            `[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))?.click()`,
          )
          await new Promise((r) => setTimeout(r, 1500))
        }
        const image = await mainWindow?.webContents.capturePage()
        if (image) writeFileSync(shotPath, image.toPNG())
        app.quit()
      }, 5000)
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.whenReady().then(async () => {
  // Settings files left behind by a crash point at a port that no longer exists.
  rmSync(hooksDir(), { recursive: true, force: true })
  try {
    hookServer = await startHookServer((event: AgentEvent) => send('agent:event', event))
  } catch (err) {
    // Sessions still run; they just report no status beyond running and exited.
    console.error('Could not start the status hook server:', err)
  }
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  for (const p of ptys.values()) p.kill()
  ptys.clear()
  hookServer?.close()
  stopAllCodexWatches()
  rmSync(hooksDir(), { recursive: true, force: true })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
