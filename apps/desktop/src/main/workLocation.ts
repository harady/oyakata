import type { IpcMain } from 'electron'
import { applyStatePatch, botSessionTest, folderTrustedHere, isHere, parsePlace, isValidVendorSessionId, sameLaunchOptions, type Session, startLaunchOptions, type StatePatch, usesClaudeStream, usesCodexAppServer, vendorCommand, vendorEnv } from '@oyakata/core'
import type { NewWorktreeWith, SpawnReply, WorkLocationPlan, WorkLocationResult } from '../shared/api'
import { pendingApprovals } from './approvals'
import { appState, keepState, savedSettings, saveState, sessionById } from './appState'
import { listBots } from './bots'
import { claudeInOwnWorktree } from './chatRead'
import { streamInputUnderWay, streamTasks } from './claudeStreamSessions'
import { codexServerIdle } from './codexAppServerSessions'
import { folderTrusted, TRUST_FIRST } from './folderTrust'
import { movingSessions, ptys, sendStatePatch, sessionFolders, starting, statuses, stops, unconfirmedCodex } from './mainContext'
import { moveHere, planHere, type PlanHere } from './moveHere'
import { moveThere, planThere, type PlanThere } from './moveToMachine'
import { makeFresh, type MadeFresh, planFresh, type PlanFresh } from './moveToNewWorktree'
import { isLocalPath } from './pathChecks'
import { mailNotStartedAgain, mailSessionStopped, mailStatusChanged } from './sessionMail'
import { runsHere, type SessionRuntime, stopCodexProcess, stopSession } from './sessionRuntime'
import { openedByLink, workLocationPlan, sameFolder, toWhereOpened } from './worktrees'

const onMachine = (target: unknown): target is string => typeof target === 'string' && !isHere(target) && !!parsePlace(target)?.machine

type Plan = PlanThere & PlanHere & PlanFresh
const newWorktreeWith = (takes: unknown): NewWorktreeWith | undefined => (takes === 'changes' || takes === 'conversation' ? takes : undefined)

const NOT_SAVED = 'The new location could not be saved, so the conversation stays where it was.'
const CHANGED = 'The worktrees changed. Review them again before moving.'
const MOVE_FAILED = 'The move failed. The conversation reopened in its original folder.'
const CLAUDE_BUSY = 'Wait for Claude to finish and try again.'
const CODEX_BUSY = 'Wait for Codex to finish and try again.'

/** Moves a Claude Code or Codex conversation to another work area: stopped where it was, reopened in the other. */
export function registerWorkLocationIpc(ipcMain: IpcMain, { startCodexServer }: { startCodexServer: SessionRuntime['startCodexServer'] }): void {
  ipcMain.handle('work-location:plan', async (_e, id: unknown, target: unknown, takes: unknown) => {
    if (typeof id !== 'string' || !(isLocalPath(target) || onMachine(target))) return null
    const session = movableSession(id)
    if (!session) return null
    const plan = await planFor(session, target, newWorktreeWith(takes))
    if (!plan) return null
    // What only the move itself needs stays here.
    const { there: _there, here: _here, fresh: _fresh, ...shown } = plan
    return shown
  })

  ipcMain.handle('work-location:change', (_e, id: unknown, target: unknown, revision: unknown, trusted: unknown, takes: unknown): WorkLocationResult | Promise<WorkLocationResult> => {
    if (typeof id !== 'string' || !(isLocalPath(target) || onMachine(target)) || typeof revision !== 'string') {
      return { ok: false, error: 'The worktree could not be verified.' }
    }
    if (movingSessions.has(id)) return { ok: false, error: 'This conversation is already moving.' }
    const claude = sessionById(id)?.vendor === 'claude'
    // Of one that goes on on another machine too: nothing runs there until the page starts it.
    const byPage = claude || onMachine(target) || onMachine(sessionById(id)?.cwd)
    // Looked at before the move begins, as no message is taken from then on: one kept for the end
    // of the turn would be given and refused, were the turn to end meanwhile.
    if (claude && claudeBusy(id)) return { ok: false, error: CLAUDE_BUSY }
    const move = byPage ? moveStopped : moveCodex
    const moving = move(id, target, revision, typeof trusted === 'string' ? trusted : undefined, newWorktreeWith(takes)).finally(() => {
      movingSessions.delete(id)
      // The page starts it again, and its start says how that went.
      if (byPage) return
      if (!ptys.has(id) || unconfirmedCodex.has(id)) return mailNotStartedAgain(id)
      const status = statuses.get(id)?.status
      if (status) mailStatusChanged(id, status)
    })
    movingSessions.set(id, moving)
    return moving
  })

  function movableSession(id: string): (Session & { vendorSessionId: string }) | null {
    const session = sessionById(id)
    if (!session || !(usesCodexAppServer(session) || usesClaudeStream(session)) || session.draft || session.archived || !isValidVendorSessionId(session.vendorSessionId)) return null
    return { ...session, vendorSessionId: session.vendorSessionId! }
  }

  /** How the move would go, and whether the session's agent waits there for the person to trust the folder. */
  async function planFor(session: Session & { vendorSessionId: string }, target: string, takes?: NewWorktreeWith): Promise<Plan | null> {
    if (takes) {
      if (!isLocalPath(session.cwd) || target !== session.cwd || botSessionTest(listBots(), process.platform)(session)) return null
      const plan = await planFresh(session, takes)
      const settings = savedSettings()
      return !plan || plan.blocked || (await folderTrusted(settings, session.vendor, plan.root, vendorEnv(settings, session.vendor, session.account))) ? plan : { ...plan, trust: plan.root }
    }
    if (onMachine(session.cwd)) return isLocalPath(target) ? planBack(session, target) : null
    if (!isLocalPath(session.cwd)) return null
    if (onMachine(target)) {
      // A bot's folder is its own, and is here.
      if (botSessionTest(listBots(), process.platform)(session)) return null
      const plan = await planThere(session, target)
      return !plan || plan.blocked || folderTrustedHere(savedSettings(), plan.root) ? plan : { ...plan, trust: plan.root }
    }
    const found = await workLocationPlan(session.cwd, target)
    if (!found) return null
    const plan = await toWhereOpened(session, found)
    // A bot works in the folder that is its own, and what is in that folder is listed as the bot's.
    const isBots = botSessionTest(listBots(), process.platform)
    if (plan.elsewhere && (isBots(session) || isBots({ id: session.id, cwd: plan.to.cwd }))) return null
    const settings = savedSettings()
    return await folderTrusted(settings, session.vendor, plan.to.cwd, vendorEnv(settings, session.vendor, session.account)) ? plan : { ...plan, trust: plan.to.cwd }
  }

  /** How a chat that was moved to another machine would come back. One begun there stays there. */
  async function planBack(session: Session & { vendorSessionId: string }, target: string): Promise<PlanHere | null> {
    const isBots = botSessionTest(listBots(), process.platform)
    if (!(session.movedFrom || session.carried) || isBots(session) || isBots({ id: session.id, cwd: target })) return null
    const plan = await planHere(session, target)
    if (!plan || plan.blocked) return plan
    const settings = savedSettings()
    return await folderTrusted(settings, session.vendor, plan.root, vendorEnv(settings, session.vendor, plan.here?.account)) ? plan : { ...plan, trust: plan.root }
  }

  /**
   * The session as it is kept once moved: true when that is saved, so that the app opened again finds
   * it there. Left as it was otherwise. A worktree made for it is not its own to remove any more.
   */
  async function keepMoved(id: string, plan: WorkLocationPlan): Promise<boolean> {
    const toLocal = sameFolder(plan.root, plan.to.path)
    const session = sessionById(id)
    const openedAt = session && !plan.elsewhere ? openedByLink(session, plan.root) : undefined
    return keep(
      id,
      { cwd: plan.to.cwd, ...(!toLocal ? { existingWorktree: { root: plan.root, path: plan.to.path, branch: plan.to.branch ?? '', ...(openedAt ? { openedAt } : {}) } } : {}) },
      ['worktree', 'worktreeOnBranch', ...(toLocal ? ['existingWorktree'] : [])],
    )
  }

  /** The session kept as being in a worktree just made for it: what the page is told, or null when that was not saved. */
  async function keepFresh(id: string, plan: Plan, { cwd, tree, emptySubmodules }: MadeFresh): Promise<WorkLocationResult | null> {
    if (!(await keep(id, { cwd, worktree: tree }, ['existingWorktree', 'worktreeOnBranch']))) return null
    return { ok: true, cwd, made: { tree, ...(emptySubmodules ? { emptySubmodules } : {}) }, ...(plan.from.dirty ? { left: plan.from.cwd } : {}) }
  }

  /** Changes a session as it is kept: true once that is saved, and left as it was otherwise. */
  async function keep(id: string, set: Record<string, unknown>, unset: string[]): Promise<boolean> {
    const saved = (appState() as { sessions?: Record<string, unknown>[] } | null)?.sessions?.find((s) => s.id === id)
    const before = [...Object.keys(set), ...unset].map((name) => ({ name, value: saved?.[name] }))
    const patch: StatePatch = { sessions: { change: [{ id, set, unset }] } }
    keepState(applyStatePatch(appState(), patch))
    if (!(await saveState().catch(() => false))) {
      keepState(applyStatePatch(appState(), { sessions: { change: [{
        id,
        set: Object.fromEntries(before.flatMap(({ name, value }) => (value === undefined ? [] : [[name, value]]))),
        unset: before.flatMap(({ name, value }) => (value === undefined ? [name] : [])),
      }] } }))
      return false
    }
    sendStatePatch(patch)
    return true
  }

  function claudeBusy(id: string): boolean {
    const status = statuses.get(id)?.status
    return status === 'working' || status === 'needs-approval' || status === 'background' || starting.has(id) ||
      // Given a message, and its turn not begun yet as far as its status says.
      streamInputUnderWay(id) ||
      // Left running in the session host, and not taken up yet: what it does is not known here.
      (runsHere(id) && !ptys.has(id)) ||
      streamTasks(id).some((task) => task.status === 'running') || pendingApprovals().some((p) => p.sessionId === id)
  }

  async function codexBusy(id: string, { vendorSessionId, cwd }: Session & { vendorSessionId: string }): Promise<boolean> {
    const busy = () => {
      const status = statuses.get(id)?.status
      return status === 'working' || status === 'needs-approval' || starting.has(id) || unconfirmedCodex.has(id) ||
        // Left running in the session host, and not taken up yet.
        (runsHere(id) && !ptys.has(id)) || pendingApprovals().some((p) => p.sessionId === id)
    }
    return busy() || (ptys.has(id) && !(await codexServerIdle(id, vendorSessionId, cwd))) || busy()
  }

  /**
   * Claude Code resumes a conversation from any folder and tells its model of the new one. So the
   * session is kept as moved between the two runs, and the page starts it again as it starts any
   * chat: with the question whether the folder is trusted, and what went wrong shown in its pane.
   * Codex too, when it goes to another machine or comes back: there it is another conversation, given this one.
   */
  async function moveStopped(id: string, target: string, revision: string, trusted?: string, takes?: NewWorktreeWith): Promise<WorkLocationResult> {
    const original = movableSession(id)
    if (!original) return { ok: false, error: 'This conversation is no longer available.' }
    const changed = async () => {
      const plan = await planFor(original, target, takes)
      const now = movableSession(id)
      return !plan || plan.blocked || plan.revision !== revision || now?.vendorSessionId !== original.vendorSessionId || now.cwd !== original.cwd ? null : plan
    }
    const first = await changed()
    if (!first) return { ok: false, error: CHANGED }
    if (first.trust && first.trust !== trusted) return { ok: false, error: TRUST_FIRST }
    const claude = original.vendor === 'claude'
    if (claude && (first.here ? first.here.entered : await claudeInOwnWorktree(original.vendorSessionId))) return { ok: false, error: 'Claude is in a worktree it entered by itself. Ask it to leave that worktree, then try again.' }
    if (claude ? claudeBusy(id) : await codexBusy(id, original)) return { ok: false, error: claude ? CLAUDE_BUSY : CODEX_BUSY }
    const running = ptys.has(id)
    if (!(await stopSession(id, running))) {
      mailNotStartedAgain(id)
      return { ok: false, error: `${claude ? 'Claude' : 'Codex'} did not stop in time, so the conversation was not moved. Once it has, restart it from the pane header.` }
    }
    // Looked at again with nothing running there: a last change stays with the folder it was made in.
    const plan = await changed()
    const restart = running ? { restart: true as const } : {}
    // Its trust may be gone meanwhile too, as where another machine answers to its name now.
    if (plan?.trust && plan.trust !== trusted) return { ok: false, error: TRUST_FIRST, ...restart }
    if (plan?.there || plan?.here) {
      const kept = (set: Record<string, unknown>, unset: string[]) => keep(id, set, unset)
      const moved = plan.there ? await moveThere(original, plan, plan.there, kept) : await moveHere(original, plan, plan.here!, kept)
      // It starts there at once: that it can is best seen now.
      return moved.ok ? { ...moved, restart: true } : { ...moved, ...restart }
    }
    if (plan?.fresh) {
      const made = await makeFresh(original, plan, plan.fresh)
      if (!made.ok) return { ...made, ...restart }
      return { ...((await keepFresh(id, plan, made)) ?? { ok: false, error: NOT_SAVED, ...(await made.takeBack()) }), ...restart }
    }
    const moved = !!plan && await keepMoved(id, plan)
    if (moved) return { ok: true, cwd: plan.to.cwd, ...restart }
    return { ok: false, error: plan ? NOT_SAVED : CHANGED, ...restart }
  }

  async function moveCodex(id: string, target: string, revision: string, trusted?: string, takes?: NewWorktreeWith): Promise<WorkLocationResult> {
    const original = movableSession(id)
    if (!original) return { ok: false, error: 'This conversation is no longer available.' }
    const stopCount = stops.get(id)
    const stillThere = () => {
      const current = movableSession(id)
      return current?.vendorSessionId === original.vendorSessionId && current.cwd === original.cwd && stops.get(id) === stopCount ? current : null
    }
    const plan = await planFor(original, target, takes)
    if (plan?.trust && plan.trust !== trusted) return { ok: false, error: TRUST_FIRST }
    if (!plan || plan.blocked || plan.revision !== revision || !stillThere()) return { ok: false, error: CHANGED }
    const oldProcess = ptys.get(id)
    const runningIn = sessionFolders.get(id)
    const busy = () => {
      const status = statuses.get(id)?.status
      return status === 'working' || status === 'needs-approval' || pendingApprovals().some((p) => p.sessionId === id)
    }
    if (!oldProcess || !runningIn || !sameFolder(runningIn, original.cwd) || busy() ||
        !(await codexServerIdle(id, original.vendorSessionId, original.cwd)) || ptys.get(id) !== oldProcess || !stillThere() || busy()) {
      return { ok: false, error: CODEX_BUSY }
    }
    const session = stillThere()!
    // From here on, also if it does not end in time: what it is given would be lost with it.
    unconfirmedCodex.add(id)
    mailSessionStopped(id, true)
    if (!(await stopCodexProcess(oldProcess))) return { ok: false, error: 'Codex did not stop in the original folder.' }
    if (!stillThere()) return { ok: false, error: 'This conversation is no longer available.' }

    // Looked at again with nothing running there, before anything is made of it.
    const fresh = plan.fresh ? await planFor(session, target, takes) : null
    const made = !plan.fresh ? null : fresh?.fresh && fresh.revision === revision ? await makeFresh(session, fresh, fresh.fresh) : { ok: false as const, error: CHANGED }
    const to = made?.ok ? made.cwd : plan.to.cwd
    const resumed = made && !made.ok ? null : await resumeForHandoff(session, to, !!plan.trust)
    const checked = !resumed?.ok ? null : made ? { revision } : await workLocationPlan(original.cwd, target)
    const current = stillThere()
    if (resumed?.ok && checked?.revision === revision && current && ptys.has(id) && sameLaunchOptions(startLaunchOptions(current), startLaunchOptions(session))) {
      const kept: WorkLocationResult | null = made?.ok ? await keepFresh(id, plan, made) : (await keepMoved(id, plan)) ? { ok: true, cwd: to } : null
      if (kept) {
        unconfirmedCodex.delete(id)
        return kept
      }
    }

    const failedProcess = ptys.get(id)
    if (failedProcess && !(await stopCodexProcess(failedProcess))) {
      return { ok: false, error: 'Codex did not stop in the destination folder.' }
    }
    // With nothing running in it any more.
    const failed: WorkLocationResult = !made ? { ok: false, error: MOVE_FAILED } : made.ok ? { ok: false, error: MOVE_FAILED, ...(await made.takeBack()) } : made
    const restore = stillThere()
    if (!restore) return { ok: false, error: 'This conversation is no longer available.' }
    const restored = await resumeForHandoff(restore, restore.cwd)
    if (!restored.ok) {
      const process = ptys.get(id)
      if (process) await stopCodexProcess(process)
      return { ok: false, error: 'Could not reopen the original conversation. Start it again from the same tab.' }
    }
    unconfirmedCodex.delete(id)
    return failed
  }

  async function resumeForHandoff(session: Session, cwd: string, trusted = false): Promise<SpawnReply> {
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
      ...(trusted ? { folderTrusted: true } : {}),
      env: vendorEnv(settings, 'codex', session.account),
      stream: { resume: session.vendorSessionId, options: startLaunchOptions(session) },
    }, finish)
    if (!started.ok) return started
    const timer = setTimeout(() => finish('Codex did not reopen the conversation.'), 15_000)
    const error = await ready
    clearTimeout(timer)
    return error ? { ok: false, error } : started
  }
}
