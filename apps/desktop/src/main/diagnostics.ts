// Help › Save diagnostic bundle: the app's logs and the facts of this build and its sessions in
// one zip, to attach to a report. The names a person gave and the places on their computer are
// hidden first (see makeRedactor); the person is shown what goes in, and may look at the files,
// before choosing where to save. Nothing is sent anywhere.

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import { aboutLines, everyWorkbench, makeRedactor, makeZip, parseState, vendorById, vendorCommand, type ZipEntry } from '@oyakata/core'
import { aboutFacts } from './about'
import { agentVersion } from './agentCheck'
import { logsFolder } from './appLog'
import { openLocalPath } from './outsideApp'

/** A log bigger than this is cut to its end: the latest lines are the ones that matter. */
const LOG_KEEP = 512 * 1024

export interface DiagnosticSources {
  /** The app's state as saved (what `appState()` holds). */
  state: unknown
  statusOf: (sessionId: string) => string | undefined
}

function readLog(name: string): string {
  try {
    const text = readFileSync(join(logsFolder(), name), 'utf8')
    return text.length > LOG_KEEP ? `… (the start is not kept)\n${text.slice(-LOG_KEEP)}` : text
  } catch {
    return ''
  }
}

/** The agents the sessions use, each asked its version (at the same time: they are few), one line each. */
export async function agentVersionLines(savedState: unknown): Promise<string[]> {
  const state = parseState(savedState)
  const vendors = [...new Set((state?.sessions ?? []).map((s) => s.vendor))].filter((v) => v !== 'shell')
  return Promise.all(vendors.map(async (v) => {
    const version = await agentVersion(v, vendorCommand(state?.settings, v)).catch(() => '')
    return `${vendorById(v).label}: ${version || 'not known'}`
  }))
}

/** The files of the bundle, with the names and places hidden. */
export async function diagnosticFiles(from: DiagnosticSources): Promise<ZipEntry[]> {
  const state = parseState(from.state)
  const sessions = state?.sessions ?? []
  const workbenches = state?.workbenches ?? []
  // Conversations kept for the history: nothing of them goes in, and a log may still name one.
  const elsewhere = state?.farConversations ?? []
  const hide = makeRedactor({
    sessions: [...sessions, ...elsewhere].map((s) => s.title),
    workbenches: everyWorkbench(state).map((w) => w.name),
    folders: [...sessions, ...elsewhere].map((s) => s.cwd),
    user: userInfo().username,
    places: [app.getPath('userData'), homedir()],
  })
  const versions = await agentVersionLines(from.state)
  const lines = sessions.map((s, i) => {
    const bits = [s.vendor, from.statusOf(s.id) ?? 'not-started', s.chatOnly ? 'chat' : s.view === 'chat' ? 'chat view' : 'terminal', s.launch?.model ? `model ${s.launch.model}` : '', s.vendorSessionId ? 'has a conversation' : '']
    return `session ${i + 1}: ${bits.filter(Boolean).join(', ')}`
  })
  const summary = [
    ...aboutLines(aboutFacts()),
    `Saved: ${new Date().toISOString()}`,
    `Sessions: ${sessions.length}`,
    `Workbenches: ${workbenches.length}`,
    ...(versions.length ? ['', 'Agents:', ...versions] : []),
    '',
    ...lines,
    '',
  ].join('\n')
  return [
    { name: 'about.txt', data: hide(summary) },
    { name: 'main.log', data: hide(readLog('main.log')) },
    { name: 'main.old.log', data: hide(readLog('main.old.log')) },
  ].filter((f) => f.data.trim())
}

const bytes = (n: number): string => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`)

/**
 * Shows what the bundle holds and saves it where the person chooses. In a test run, what it
 * would have saved is noted instead (`oyakataTestDiagnostics`).
 */
export async function saveDiagnosticBundle(w: BrowserWindow, from: DiagnosticSources, hiddenWindow: boolean, ja: boolean): Promise<void> {
  const files = await diagnosticFiles(from)
  if (hiddenWindow) {
    ;(globalThis as { oyakataTestDiagnostics?: unknown }).oyakataTestDiagnostics = files
    return
  }
  const preview = files.find((f) => f.name === 'about.txt')?.data ?? ''
  const detail = [...files.map((f) => `${f.name}  (${bytes(f.data.length)})`), '', preview].join('\n')
  const read = { folder: '' }
  try {
    await offerBundle(w, files, detail, read, ja)
  } finally {
    // On Linux what was shown does not stay in the folder for temporary files.
    if (read.folder && process.platform === 'linux') await rm(read.folder, { recursive: true, force: true }).catch(() => {})
  }
}

/** Asks what to do with the bundle until it is saved or left. `read.folder` is where its files were put to be read. */
async function offerBundle(w: BrowserWindow, files: ZipEntry[], detail: string, read: { folder: string }, ja: boolean): Promise<void> {
  const buttons = ja ? ['保存…', 'ファイルを表示', 'キャンセル'] : ['Save…', 'View files', 'Cancel']
  for (;;) {
    const { response } = await dialog.showMessageBox(w, {
      type: 'info',
      title: ja ? '診断バンドル' : 'Diagnostic bundle',
      message: ja ? '次の内容を 1 つの zip にまとめて保存します' : 'This is what the zip will contain',
      detail: `${ja ? 'セッションなどの名前・フォルダーの場所・ユーザー名・メール・鍵らしい文字は伏せてあります。どこにも送信しません。' : 'Names, folder paths, the user name, mail addresses and anything like a key are hidden. Nothing is sent.'}\n\n${detail}`,
      buttons,
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    if (response === 1) {
      // The very files that would be saved, to read in full.
      if (!read.folder) {
        read.folder = mkdtempSync(join(tmpdir(), 'oyakata-diagnostics-'))
        for (const f of files) writeFileSync(join(read.folder, f.name), f.data, { mode: 0o600 })
      }
      await openLocalPath(read.folder)
      continue
    }
    if (response !== 0) return
    break
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    title: ja ? '診断バンドルを保存' : 'Save diagnostic bundle',
    defaultPath: join(app.getPath('documents'), `oyakata-diagnostics-${stamp}.zip`),
    filters: [{ name: 'zip', extensions: ['zip'] }],
  })
  if (canceled || !filePath) return
  writeFileSync(filePath, makeZip(files))
}
