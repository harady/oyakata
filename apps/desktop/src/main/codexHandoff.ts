import type { IpcMain } from 'electron'
import { isAbsolute } from 'node:path'
import { applyStatePatch, isNetworkPath, isValidVendorSessionId, parseState, sameLaunchOptions, type Session, startLaunchOptions, type StatePatch, usesCodexAppServer, vendorCommand, vendorEnv } from '@oyakata/core'
import type { CodexWorktreeResult, SpawnReply } from '../shared/api'
import { pendingApprovals } from './approvals'
import { appState, keepState, savedSettings } from './appState'
import { codexServerIdle } from './codexAppServerSessions'
import { movingCodex, openWindows, ptys, sessionFolders, statuses, stops, unconfirmedCodex } from './mainContext'
import { type SessionRuntime, stopCodexProcess } from './sessionRuntime'
import { codexWorktreePlan, sameFolder } from './worktrees'

/** Moves a Codex conversation to another work area: stopped where it was, reopened in the other. */
export function registerCodexHandoffIpc(ipcMain: IpcMain, { startCodexServer }: { startCodexServer: SessionRuntime['startCodexServer'] }): void {
  ipcMain.handle('codex:worktree-plan', (_e, id: unknown, target: unknown) => {
    if (typeof id !== 'string' || typeof target !== 'string' || !isAbsolute(target) || isNetworkPath(target)) return null
    const session = handoffSession(id)
    return session ? codexWorktreePlan(session.cwd, target) : null
  })

  ipcMain.handle('codex:move-worktree', (_e, id: unknown, target: unknown, revision: unknown): CodexWorktreeResult | Promise<CodexWorktreeResult> => {
    if (typeof id !== 'string' || typeof target !== 'string' || !isAbsolute(target) || isNetworkPath(target) || typeof revision !== 'string') {
      return { ok: false, error: 'The worktree could not be verified.' }
    }
    if (movingCodex.has(id)) return { ok: false, error: 'This conversation is already moving.' }
    const moving = moveCodexWorktree(id, target, revision).finally(() => movingCodex.delete(id))
    movingCodex.set(id, moving)
    return moving
  })

  function handoffSession(id: string): (Session & { vendorSessionId: string }) | null {
    const session = parseState(appState())?.sessions.find((s) => s.id === id)
    if (!session || !usesCodexAppServer(session) || session.draft || session.archived || !isValidVendorSessionId(session.vendorSessionId)) return null
    return { ...session, vendorSessionId: session.vendorSessionId! }
  }

  async function moveCodexWorktree(id: string, target: string, revision: string): Promise<CodexWorktreeResult> {
    const original = handoffSession(id)
    if (!original) return { ok: false, error: 'This conversation is no longer available.' }
    const stopCount = stops.get(id)
    const stillThere = () => {
      const current = handoffSession(id)
      return current?.vendorSessionId === original.vendorSessionId && current.cwd === original.cwd && stops.get(id) === stopCount ? current : null
    }
    const plan = await codexWorktreePlan(original.cwd, target)
    if (!plan || plan.blocked || plan.revision !== revision || !stillThere()) return { ok: false, error: 'The work areas changed. Review them again before moving.' }
    const oldProcess = ptys.get(id)
    const runningIn = sessionFolders.get(id)
    const busy = () => {
      const status = statuses.get(id)?.status
      return status === 'working' || status === 'needs-approval' || pendingApprovals().some((p) => p.sessionId === id)
    }
    if (!oldProcess || !runningIn || !sameFolder(runningIn, original.cwd) || busy() ||
        !(await codexServerIdle(id, original.vendorSessionId, original.cwd)) || ptys.get(id) !== oldProcess || !stillThere() || busy()) {
      return { ok: false, error: 'Wait for Codex to finish and try again.' }
    }
    const session = stillThere()!
    if (!(await stopCodexProcess(oldProcess))) return { ok: false, error: 'Codex did not stop in the original folder.' }
    if (!stillThere()) return { ok: false, error: 'This conversation is no longer available.' }

    unconfirmedCodex.add(id)
    const resumed = await resumeForHandoff(session, plan.to.cwd)
    const checked = resumed.ok ? await codexWorktreePlan(original.cwd, target) : null
    const current = stillThere()
    if (resumed.ok && checked?.revision === revision && current && ptys.has(id) &&
        sameLaunchOptions(startLaunchOptions(current), startLaunchOptions(session))) {
      const toLocal = sameFolder(plan.root, plan.to.path)
      const patch: StatePatch = { sessions: { change: [{
        id,
        set: { cwd: plan.to.cwd, ...(!toLocal ? { existingWorktree: { root: plan.root, path: plan.to.path, branch: plan.to.branch ?? '' } } : {}) },
        unset: ['worktree', 'worktreeOnBranch', ...(toLocal ? ['existingWorktree'] : [])],
      }] } }
      keepState(applyStatePatch(appState(), patch))
      for (const w of openWindows()) w.win.webContents.send('state:patched', patch, w.applied)
      unconfirmedCodex.delete(id)
      return { ok: true }
    }

    const failedProcess = ptys.get(id)
    if (failedProcess && !(await stopCodexProcess(failedProcess))) {
      return { ok: false, error: 'Codex did not stop in the destination folder.' }
    }
    const restore = stillThere()
    if (!restore) return { ok: false, error: 'This conversation is no longer available.' }
    const restored = await resumeForHandoff(restore, restore.cwd)
    if (!restored.ok) {
      const failed = ptys.get(id)
      if (failed) await stopCodexProcess(failed)
      return { ok: false, error: 'Could not reopen the original conversation. Start it again from the same tab.' }
    }
    unconfirmedCodex.delete(id)
    return { ok: false, error: 'The move failed. The conversation reopened in its original folder.' }
  }

  async function resumeForHandoff(session: Session, cwd: string): Promise<SpawnReply> {
    let finish!: (error?: string) => void
    const ready = new Promise<string | undefined>((resolve) => { finish = resolve })
    const settings = savedSettings()
    const started = await startCodexServer({
      sessionId: session.id,
      vendor: 'codex',
      cwd,
      cols: 0,
      rows: 0,
      command: vendorCommand(settings, 'codex'),
      env: vendorEnv(settings, 'codex'),
      stream: { resume: session.vendorSessionId, options: startLaunchOptions(session) },
    }, finish)
    if (!started.ok) return started
    const timer = setTimeout(() => finish('Codex did not reopen the conversation.'), 15_000)
    const error = await ready
    clearTimeout(timer)
    return error ? { ok: false, error } : started
  }
}
