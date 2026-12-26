import { useEffect, useRef, type RefObject } from 'react'
import { newSessionView, newId, folderName, type SessionWorktree, newSessionDefaults, launchToStartAfterReading, addStartedSession, archiveSession, PHONE_START_TASK_ID, sessionsInLayout, type ScheduledTask, type AppState, projectMuted, projectFolder, runsChatOnly, unattendedDefaults, isHere, toldPermission, sameAccountFolder } from '@oyakata/core'
import type { BotWorkStart, EmptySubmodule } from '../../../shared/api'
import { knownPlace } from '../sameProjects'
import * as terminals from '../terminalPool'
import { startProblem } from '../missingAgent'
import { t } from '../i18n'
import { worktreeProblem } from '../ownWords'
import { noteEmptySubmodules, noteOlderBase, noteUnlinkedItem, noteUntrusted } from '../worktreeSetupBar'
import { makeWorktree, whyNotMade, worktreeMade } from './newWorktree'
import { setUpWorktree } from './setUpWorktree'

/** Whether a bot's work conversation is at something that would end with it, or is in a pane of any workbench. */
function workInUse(state: AppState, sessionId: string): boolean {
  const status = terminals.statusOf(sessionId)
  return status === 'working' || status === 'background' || status === 'needs-approval' || state.workbenches.some((w) => sessionsInLayout(w.layout).includes(sessionId))
}

export function useScheduledStarts(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void) {
  // A scheduled task's runs the main process asked this window to start (see scheduledTasks.ts).
  // Starts the main process stopped waiting for: not to be done (see startInPage in pageActs.ts).
  const expired = useRef(new Set<number>())
  useEffect(() => window.oyakata.onScheduledExpired((n) => expired.current.add(n)), [])
  useEffect(() => {
    let taking = false
    const take = async () => {
      if (taking) return
      taking = true
      try {
        for (;;) {
          const starts = await window.oyakata.scheduledStarts()
          if (!starts.length) break
          for (const s of starts) {
            const failed = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) })
            // A bot's wake is answered once what it was given went, which may take its agent's start: the others go meanwhile.
            if ('bot' in s) void startBotWork(s.bot, () => !expired.current.has(s.n)).catch(failed).then((result) => window.oyakata.scheduledStarted(s.n, result))
            else window.oyakata.scheduledStarted(s.n, await startScheduledRef.current(s.task, s).catch(failed))
          }
        }
      } finally {
        taking = false
      }
    }
    void take()
    return window.oyakata.onScheduledWaiting(() => void take())
  }, [])
  /**
   * A bot's wake: what came in for it, given to its work conversation in its folder, started first
   * (it is not running). A new one is listed (in no pane, not marked unread: it is the bot's, not
   * the person's), the last stopped and put away, unless it is in use by then: nothing is changed, for
   * the wake to be tried again. Whether the words went.
   */
  const startBotWork = async (b: BotWorkStart, stillWanted: () => boolean): Promise<{ ok: true; sessionId: string; sent: boolean } | { ok: false; error: string; inUse?: true }> => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const current = stateRef.current
    if (!current) return { ok: false, error: 'The app is still loading' }
    const bot = (await window.oyakata.bots()).find((x) => x.id === b.botId)
    if (!bot) return { ok: false, error: 'The bot is gone' }
    const problem = await startProblem(current.settings, bot.vendor, bot.folder, newSessionView(current.settings, bot.vendor, 'chat'))
    if (problem) return { ok: false, error: problem }
    if ((await window.oyakata.missingFolders([bot.folder])).length) return { ok: false, error: `The bot's folder is not there: ${bot.folder}` }
    let session = b.isNew ? undefined : current.sessions.find((s) => s.id === b.sessionId && !s.archived)
    if (!stillWanted()) return { ok: false, error: 'It was not started in time' }
    if (!session) {
      const launch = await launchToStartAfterReading(
        bot.vendor,
        () => window.oyakata.defaultPermission(bot.vendor, bot.folder),
        () => ({ settings: (stateRef.current ?? current).settings, launch: { ...newSessionDefaults((stateRef.current ?? current).settings, bot.vendor), ...bot.launch } }),
      )
      const input = { id: b.sessionId, vendor: bot.vendor, cwd: bot.folder, title: t('{name} · Work', { name: bot.name }), launch, now: Date.now(), view: newSessionView(current.settings, bot.vendor, 'chat') }
      // Looked at last, with nothing waited for between it and the last one's stop: while this was
      // made ready, the last one may have been given work, asked the person, or been opened in a pane.
      const onItsWay = !!b.previous && (await window.oyakata.botWorkInUse(b.previous))
      if (!stillWanted()) return { ok: false, error: 'It was not started in time' }
      if (b.previous && (onItsWay || workInUse(stateRef.current ?? current, b.previous))) return { ok: false, error: 'Its last work conversation is in use', inUse: true }
      session = addStartedSession(stateRef.current ?? current, '', input).session
      // Put away, as by the person, it does not go on running where nobody sees it.
      if (b.previous) terminals.dispose(b.previous)
      update((s) => {
        const made = addStartedSession(s, '', input).state
        return b.previous && made.sessions.some((x) => x.id === b.previous && !x.archived) ? archiveSession(made, b.previous) : made
      })
    }
    const started = session
    // Started (it is not running, or new), and given the words once its agent is ready; one that
    // runs is given them by the main process, as a message from another session.
    const sent = await new Promise<boolean>((resolve) => terminals.startToSend(started, b.text, [], 'bot', resolve, stillWanted))
    return { ok: true, sessionId: started.id, sent }
  }
  const startScheduledRef = useRef<(task: ScheduledTask, also: { item?: number; replacedSeen?: number }) => Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>>(async () => ({ ok: false, error: 'The app is still loading' }))
  /**
   * A scheduled task's run: a new session in its folder (in a new worktree if it asks for one),
   * with the task's options, listed (in no pane, so nothing shown changes), unread, and started at
   * once with the task's prompt. Said by the computer too when the window is not in front.
   */
  startScheduledRef.current = async (task, { item, replacedSeen }) => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const current = stateRef.current
    if (!current) return { ok: false, error: 'The app is still loading' }
    if ((await window.oyakata.missingFolders([task.cwd])).length) return { ok: false, error: `The folder is not there: ${task.cwd}` }
    // A task that goes on in its previous session: its prompt is sent there (the session is started again if it ended).
    const again = task.continueSessionId ? current.sessions.find((s) => s.id === task.continueSessionId && !s.archived && s.vendor === task.vendor && s.cwd === task.cwd && (!!task.chat || sameAccountFolder(s.account?.folder, task.account?.folder))) : undefined
    if (task.chat && !again) return { ok: false, error: 'The chat is not there any more' }
    if (!again || ['not-started', 'exited'].includes(terminals.statusOf(again.id))) {
      const problem = await startProblem(current.settings, task.vendor, task.cwd, again && (runsChatOnly(again) ? 'chat' : 'terminal'))
      if (problem) return { ok: false, error: problem }
    }
    if (again) {
      window.oyakata.setUnread(again.id, true, true)
      terminals.startHidden(again, replacedSeen)
      terminals.sendWhenReady(again.id, task.prompt, undefined, { vendor: task.vendor, attachments: [], source: 'schedule' })
      return { ok: true, sessionId: again.id }
    }
    let cwd = task.cwd
    let worktree: SessionWorktree | undefined
    let olderBase: string | undefined
    let emptySubmodules: EmptySubmodule[] | undefined
    let untrusted: string[] | undefined
    // The folder's own worktree, if it is in one, read before another may be made for the task.
    const own = (await window.oyakata.worktreeOf(cwd).catch(() => null)) ?? undefined
    const project = projectFolder({ cwd, worktree: own })
    if (task.worktree) {
      const settings = stateRef.current?.settings
      const made = await makeWorktree(settings, cwd, { vendor: task.vendor, view: newSessionView(settings, task.vendor) }, task.worktreeFrom ? { from: task.worktreeFrom } : {})
      if (!made.ok) return { ok: false, error: t('Could not create the worktree: {error}', { error: whyNotMade(made, (words) => worktreeProblem(words, t)) }) }
      worktree = worktreeMade(made)
      cwd = made.cwd
      olderBase = made.olderBase
      emptySubmodules = made.emptySubmodules
      untrusted = made.untrusted
    } else {
      worktree = own
    }
    const wantedWith = (settings: AppState['settings']) => ({ ...unattendedDefaults(settings, task.vendor, project), ...task.launch })
    const read =
      task.vendor === 'shell'
        ? undefined
        : await launchToStartAfterReading(
            task.vendor,
            () => window.oyakata.defaultPermission(task.vendor, cwd, task.account?.folder),
            () => ({ settings: (stateRef.current ?? current).settings, launch: wantedWith((stateRef.current ?? current).settings) }),
          )
    const launch = isHere(cwd) ? read : toldPermission(task.vendor, read)
    const view = newSessionView(current.settings, task.vendor)
    const input = { id: newId('s'), vendor: task.vendor, cwd, title: task.name, launch, worktree, now: Date.now(), view, account: task.account, ...(task.id === PHONE_START_TASK_ID ? { byPerson: true as const } : { scheduledTask: task.id }) }
    const { session } = addStartedSession(stateRef.current ?? current, '', input)
    update((s) => addStartedSession(s, '', input).state)
    if (olderBase) noteOlderBase(session.id, olderBase)
    noteEmptySubmodules(session.id, emptySubmodules)
    if (untrusted) noteUntrusted(session.id, untrusted)
    window.oyakata.setUnread(session.id, true, true)
    if (task.worktree && worktree) setUpWorktree(stateRef, update, session.id, worktree, task.cwd)
    // Linked before it starts, as from the New session page (see draftStart.ts).
    if (item !== undefined) {
      const linked = await window.oyakata.linkItemSession(item, session.id).catch(() => ({ ok: false as const, error: 'It could not be saved.' }))
      if (!linked.ok) {
        console.warn(`Oyakata could not link the new session to item ${item}:`, linked.error)
        noteUnlinkedItem(session.id, item)
      }
    }
    terminals.startHidden(session, replacedSeen)
    if (task.id === PHONE_START_TASK_ID) terminals.sendForPhone(session.id, task.prompt, { vendor: task.vendor, attachments: [], source: 'phone' })
    else terminals.sendWhenReady(session.id, task.prompt, undefined, { vendor: task.vendor, attachments: [], source: 'schedule' })
    if (!document.hasFocus() && task.id !== PHONE_START_TASK_ID && !projectMuted((stateRef.current ?? current).settings, session, window.oyakata.platform, knownPlace)) {
      window.oyakata.notify({ sessionId: session.id, title: t('Scheduled: {name}', { name: task.name }), body: t('Started in {folder}', { folder: folderName(cwd) }) })
    }
    return { ok: true, sessionId: session.id }
  }
}
