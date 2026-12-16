import { useEffect, useRef, type RefObject } from 'react'
import { newSessionView, newId, folderName, type SessionWorktree, newSessionDefaults, worktreeOptions, launchToStartAfterReading, addStartedSession, PHONE_START_TASK_ID, type ScheduledTask, type AppState } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { t } from '../i18n'
import { noteOlderBase } from '../worktreeSetupBar'
import { setUpWorktree } from './setUpWorktree'

export function useScheduledStarts(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void) {
  // A scheduled task's runs the main process asked this window to start (see scheduledTasks.ts).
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
            const result = await startScheduledRef.current(s.task).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
            window.oyakata.scheduledStarted(s.n, result)
          }
        }
      } finally {
        taking = false
      }
    }
    void take()
    return window.oyakata.onScheduledWaiting(() => void take())
  }, [])
  const startScheduledRef = useRef<(task: ScheduledTask) => Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>>(async () => ({ ok: false, error: 'The app is still loading' }))
  /**
   * A scheduled task's run: a new session in its folder (in a new worktree if it asks for one),
   * with the task's options, listed (in no pane, so nothing shown changes), unread, and started at
   * once with the task's prompt. Said by the computer too when the window is not in front.
   */
  startScheduledRef.current = async (task) => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const current = stateRef.current
    if (!current) return { ok: false, error: 'The app is still loading' }
    if ((await window.oyakata.missingFolders([task.cwd])).length) return { ok: false, error: `The folder is not there: ${task.cwd}` }
    // A task that goes on in its previous session: its prompt is sent there (the session is started again if it ended).
    const again = task.continueSessionId ? current.sessions.find((s) => s.id === task.continueSessionId && !s.archived && s.vendor === task.vendor && s.cwd === task.cwd) : undefined
    if (again) {
      window.oyakata.setUnread(again.id, true)
      terminals.startHidden(again)
      terminals.sendWhenReady(again.id, task.prompt, undefined, { vendor: task.vendor, attachments: [] })
      return { ok: true, sessionId: again.id }
    }
    let cwd = task.cwd
    let worktree: SessionWorktree | undefined
    let olderBase: string | undefined
    if (task.worktree) {
      const made = await window.oyakata.createWorktree(cwd, worktreeOptions(stateRef.current?.settings))
      if (!made.ok) return { ok: false, error: `Could not create the worktree: ${made.error}` }
      worktree = { root: made.root, path: made.path, branch: made.branch }
      cwd = made.cwd
      olderBase = made.olderBase
    } else {
      worktree = (await window.oyakata.worktreeOf(cwd)) ?? undefined
    }
    const wantedWith = (settings: AppState['settings']) => ({ ...newSessionDefaults(settings, task.vendor), ...task.launch })
    const launch =
      task.vendor === 'shell'
        ? undefined
        : await launchToStartAfterReading(
            task.vendor,
            () => window.oyakata.defaultPermission(task.vendor, cwd),
            () => ({ settings: (stateRef.current ?? current).settings, launch: wantedWith((stateRef.current ?? current).settings) }),
          )
    const view = newSessionView(current.settings, task.vendor)
    const input = { id: newId('s'), vendor: task.vendor, cwd, title: task.name, launch, worktree, now: Date.now(), view }
    const { session } = addStartedSession(stateRef.current ?? current, '', input)
    update((s) => addStartedSession(s, '', input).state)
    if (olderBase) noteOlderBase(session.id, olderBase)
    window.oyakata.setUnread(session.id, true)
    if (task.worktree && worktree) setUpWorktree(stateRef, update, session.id, worktree, task.cwd)
    terminals.startHidden(session)
    if (task.id === PHONE_START_TASK_ID) terminals.sendForPhone(session.id, task.prompt, { vendor: task.vendor, attachments: [] })
    else terminals.sendWhenReady(session.id, task.prompt, undefined, { vendor: task.vendor, attachments: [] })
    if (!document.hasFocus() && task.id !== PHONE_START_TASK_ID) {
      window.oyakata.notify({ sessionId: session.id, title: t('Scheduled: {name}', { name: task.name }), body: t('Started in {folder}', { folder: folderName(cwd) }) })
    }
    return { ok: true, sessionId: session.id }
  }
}
