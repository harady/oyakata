import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IPty } from 'node-pty'
import * as pty from 'node-pty'
import {
  claudeHookSettings,
  codexHookArgs,
  codexHookRelay,
  conversationIdFromHook,
  quoteShellArg,
} from '@oyakata/core'
import type { AgentEvent, SpawnRequest, StatusSource } from '../shared/api'
import { stopAllCodexWatches, stopWatchingCodexSession, watchCodexSession } from './codexSessions'
import { startHookServer, type HookServer } from './hookServer'

const ptys = new Map<string, IPty>()
/** Where each running session's status comes from, for a renderer that reconnects. */
const statusSources = new Map<string, StatusSource>()
let mainWindow: BrowserWindow | null = null
let hookServer: HookServer | null = null

// Development and test hooks:
//   OYAKATA_USER_DATA    use a separate data folder (keeps tests away from your real state)
//   OYAKATA_SCREENSHOT   save a PNG of the window a few seconds after load, then quit
//   OYAKATA_SCREENSHOT_CLICK  before the screenshot, click the button with this exact label
//   OYAKATA_STATUS_SOURCE=activity  skip status hooks and estimate status from terminal activity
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

/** Each session's hook files live in a folder of their own. */
function sessionHooksDir(sessionId: string): string {
  return join(hooksDir(), sessionId.replace(/[^\w-]/g, '_'))
}

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Vendors whose status is estimated from terminal activity when there are no hooks. */
const AGENT_VENDORS = new Set(['claude', 'codex', 'grok', 'antigravity'])

/**
 * Adds status hooks to a vendor command and says where the status will come
 * from. Nothing is written to the vendors' own config files:
 * - Claude Code: a settings file for this session, passed with `--settings`.
 * - Codex: `-c` overrides that point at a relay script for this session.
 * Other vendors, and these two when their hooks cannot be set up, fall back
 * to activity-based status.
 */
function withStatusHooks(req: SpawnRequest): { command: string; statusSource: StatusSource } {
  if (!req.command || !AGENT_VENDORS.has(req.vendor)) return { command: req.command, statusSource: 'none' }
  const fallback = { command: req.command, statusSource: 'activity' as const }
  if (!hookServer || process.env.OYAKATA_STATUS_SOURCE === 'activity') return fallback
  const dir = sessionHooksDir(req.sessionId)
  const endpoint = hookServer.endpointFor(req.sessionId)
  if (req.vendor === 'claude') {
    const file = join(dir, 'claude-settings.json')
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(claudeHookSettings(endpoint), null, 2), 'utf8')
    return { command: `${req.command} --settings ${quoteShellArg(file, process.platform)}`, statusSource: 'hooks' }
  }
  if (req.vendor === 'codex') {
    const relay = codexHookRelay(endpoint, process.platform)
    const file = relay ? join(dir, relay.fileName) : null
    const args = file ? codexHookArgs(file, process.platform, sha256Hex) : null
    if (!relay || !file || !args) return fallback
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, relay.content, 'utf8')
    if (process.platform !== 'win32') chmodSync(file, 0o755)
    const quoted = args.map((a) => (a === '-c' ? a : quoteShellArg(a, process.platform)))
    return { command: [req.command, ...quoted].join(' '), statusSource: 'hooks' }
  }
  return fallback
}

function removeHookSettings(sessionId: string): void {
  rmSync(sessionHooksDir(sessionId), { recursive: true, force: true })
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
    if (ptys.has(req.sessionId)) return { ok: true, statusSource: statusSources.get(req.sessionId) ?? 'none' }
    const cwd = existsSync(req.cwd) ? req.cwd : homedir()
    const { command, statusSource } = withStatusHooks(req)
    const { file, args } = shellFor(command)
    try {
      const p = pty.spawn(file, args, {
        name: 'xterm-256color',
        cols: Math.max(req.cols, 2),
        rows: Math.max(req.rows, 2),
        cwd,
        env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
      })
      ptys.set(req.sessionId, p)
      statusSources.set(req.sessionId, statusSource)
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
        statusSources.delete(req.sessionId)
        removeHookSettings(req.sessionId)
        stopWatchingCodexSession(req.sessionId)
        send('pty:exit', req.sessionId, exitCode)
      })
      return { ok: true, statusSource }
    } catch (err) {
      removeHookSettings(req.sessionId)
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
    statusSources.delete(sessionId)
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
    hookServer = await startHookServer((event: AgentEvent) => {
      // Codex: once a hook names the conversation, the session-file search is not needed.
      if (conversationIdFromHook(event)) stopWatchingCodexSession(event.sessionId)
      send('agent:event', event)
    })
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
