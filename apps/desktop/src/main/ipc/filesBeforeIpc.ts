// A chat's files put back as they were before a message, and brought back again.
import { type IpcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { isValidVendorSessionId, CLAUDE_FILE_CHECKPOINTS_ENV, claudeRewindFilesArgs, parsePlace } from '@oyakata/core'
import { execFileHidden } from '../../shared/hiddenChild'
import { folderTrusted, TRUST_FIRST } from '../folderTrust'
import { savedSettings } from '../appState'
import { conversationFile } from '../chatWatch'
import { rewindFilesThere } from '../claudeRewind'
import { bringFilesBack, claudeTrackedFiles, dropFilesBefore, filesBeforeOf, keepFilesBefore, settleFilesBefore } from '../filesBefore'
import { send } from '../mainContext'
import { otherChangesIn } from '../otherChanges'
import { pipeCommand } from '../pipeCommand'
import { userEnv } from '../sessionHooks'

export function registerFilesBeforeIpc(ipcMain: IpcMain): void {
  // A chat's files put back as they were before one of its messages, by Claude Code itself (its
  // session stopped first: see the renderer's onRewind). What it said is returned. What the files hold
  // is kept first; when some of it cannot be, nothing is put back until the person has said yes.
  ipcMain.handle('claude:rewind-files', async (_e, req: { sessionId: string; command: string; cwd: string; env?: Record<string, string>; conversation: string; messageId: string; unkeptToo?: boolean }): Promise<{ ok: boolean; output: string; unkept?: string[] }> => {
    const rewind = claudeRewindFilesArgs(req.conversation, req.messageId)
    const there = parsePlace(req.cwd)
    if (rewind && there?.machine) return rewindFilesThere(there.machine, req.cwd, there.path, rewind)
    if (!rewind || !req.cwd || !existsSync(req.cwd)) return { ok: false, output: 'Nothing to put back.' }
    const env = { ...process.env, ...userEnv(req.env), ...CLAUDE_FILE_CHECKPOINTS_ENV }
    if (!(await folderTrusted(savedSettings(), 'claude', req.cwd, env))) return { ok: false, output: TRUST_FIRST }
    let program: { file: string; args: string[] }
    try {
      program = pipeCommand(req.command.trim() || 'claude', env, { args: rewind, cwd: req.cwd })
    } catch (err) {
      return { ok: false, output: err instanceof Error ? err.message : String(err) }
    }
    const files = await claudeTrackedFiles(conversationFile('claude', req.conversation), req.cwd)
    const kept = files ? await keepFilesBefore(req.sessionId, files, req.unkeptToo === true) : { id: null, unkept: [] }
    if (!kept.id && !req.unkeptToo) return { ok: false, output: '', unkept: kept.unkept }
    const done = await new Promise<{ ok: boolean; output: string }>((resolve) => {
      execFileHidden(program.file, program.args, { cwd: req.cwd, env, timeout: 120_000 }, (error, stdout, stderr) =>
        resolve({ ok: !error, output: `${stdout}${stderr}`.trim().slice(0, 2000) }),
      )
    })
    // Even one that failed can have put some of them back.
    if (kept.id) await settleFilesBefore(kept.id)
    send('files-before:changed')
    return done
  })
  ipcMain.handle('claude:other-changes', (_e, conversation: unknown, messageId: unknown, paths: unknown) =>
    typeof conversation === 'string' && isValidVendorSessionId(messageId) && Array.isArray(paths) && paths.every((p) => typeof p === 'string')
      ? otherChangesIn(conversationFile('claude', conversation), messageId, paths) : {})
  ipcMain.handle('files-before:of', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? filesBeforeOf(sessionId) : null))
  ipcMain.handle('files-before:bring-back', async (_e, id: unknown, over: unknown) => {
    const result = await bringFilesBack(String(id), over === true, (path) => shell.trashItem(path))
    if (!('changed' in result)) send('files-before:changed')
    return result
  })
  ipcMain.handle('files-before:drop', async (_e, sessionId: unknown) => {
    if (typeof sessionId === 'string') await dropFilesBefore(sessionId)
    send('files-before:changed')
  })
}
