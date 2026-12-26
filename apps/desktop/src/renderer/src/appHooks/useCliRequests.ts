import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { sessionArchiveRefusal, newSessionView, newId, type OpenChangeRequest, folderName, worktreeLabel, withWorktreesMadeWith, type SessionWorktree, newSessionDefaults, allowsSkippingPermissions, addFileTab, listFileTabs, workbenchForSession, applyCliRequest, addStartedSession, SPLIT_PANES_MAX, isFolderIn, isHere, permissionChoices, sessionNewLaunch, sessionNewPermission, sessionNewRefusal, effortLabel, findModel, vendorCommand, type CliReply, type SessionNewRequest, vendorById, type AppState, type Session, accountSaid, projectAccount, projectMuted, projectFolder } from '@oyakata/core'
import { EditorDocument } from '../editorDocument'
import { knownPlace } from '../sameProjects'
import { startProblem } from '../missingAgent'
import * as terminals from '../terminalPool'
import { t } from '../i18n'
import type { EmptySubmodule } from '../../../shared/api'
import { noteEmptySubmodules, noteOlderBase, noteUntrusted } from '../worktreeSetupBar'
import { makeWorktree, whyNotMade, worktreeMade } from './newWorktree'
import { setUpWorktree } from './setUpWorktree'
import { createSessionRemoval, type SessionUndo } from './sessionRemoval'
import { heldOf } from '../heldMessages'
import { archiveReply } from '../archiveWorktree'

export function useCliRequests(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void, setCliChanges: Dispatch<SetStateAction<ReadonlyMap<string, OpenChangeRequest>>>, botConversations: RefObject<ReadonlySet<string>>, openFolder: RefObject<(folder: string, callerId: string) => CliReply>, setArchiveUndo: Dispatch<SetStateAction<SessionUndo | null>>) {
  // `oyakata session rename` and `oyakata workbench rename`, run inside a session.
  useEffect(
    () =>
      window.oyakata.onCliRequest((id, sessionId, request) => {
        if (request.kind === 'session-new') {
          void startFromCliRef.current(request, sessionId).then(
            (reply) => window.oyakata.answerCli(id, reply),
            (e: unknown) => window.oyakata.answerCli(id, { ok: false, message: `oyakata: the session could not be started (${e instanceof Error ? e.message : String(e)})` }),
          )
          return
        }
        const current = stateRef.current
        if (!current) return window.oyakata.answerCli(id, { ok: false, message: 'oyakata: the app is still loading' })
        if (request.kind === 'archive-started') {
          const target = current.sessions.find((s) => s.id === request.target)
          if (!target || !current.sessions.some((s) => s.id === sessionId && !s.archived && !s.draft)) {
            return window.oyakata.answerCli(id, { ok: false, message: 'oyakata: the session is no longer in the app' })
          }
          const pending = heldOf(target.id).length > 0 || terminals.messagePending(target.id) || terminals.composingIn(target.id) || terminals.mayBeWorking(target.id)
          const refusal = sessionArchiveRefusal(sessionId, target, terminals.statusOf(target.id), pending, request.stoppedConversation)
          if (refusal) return window.oyakata.answerCli(id, { ok: false, message: refusal })
          createSessionRemoval({ stateRef, state: current, update, setArchiveUndo }).archiveSessions([target])
          void archiveReply(target, window.oyakata.worktreeHasChanges).then((message) => window.oyakata.answerCli(id, { ok: true, message }))
          return
        }
        if (request.kind === 'file-list') {
          const reply = listFileTabs(current, sessionId, request.json, (path) => EditorDocument.find(path)?.dirty ?? false)
          return window.oyakata.answerCli(id, reply)
        }
        if (request.kind === 'open' && request.folder) return window.oyakata.answerCli(id, openFolder.current(request.file, sessionId))
        if (request.kind === 'open') {
          const { reply } = addFileTab(current, sessionId, request.file)
          if (reply.ok) update((s) => addFileTab(s, sessionId, request.file).state)
          return window.oyakata.answerCli(id, reply)
        }
        if (request.kind === 'open-change' || request.kind === 'open-changed-files') {
          const session = current.sessions.find((s) => s.id === sessionId && s.cwd === request.folder)
          if (!session || !workbenchForSession(current, sessionId)) {
            return window.oyakata.answerCli(id, { ok: false, message: 'oyakata: no workbench shows this session in that folder' })
          }
          if (request.kind === 'open-change') {
            setCliChanges((pending) => new Map(pending).set(sessionId, request))
            const result = { path: request.file.path, scope: request.scope }
            const message = request.json ? JSON.stringify(result) : `Prepared the ${request.scope} diff for ${request.file.path} in Changes`
            return window.oyakata.answerCli(id, { ok: true, message })
          }
          if (request.files.length > 0) {
            update((s) => request.files.reduceRight((next, file) => addFileTab(next, sessionId, file).state, s))
          }
          const result = { files: request.files, more: request.more }
          const message = request.json ? JSON.stringify(result) : request.files.length === 0
            ? 'No changed files to open'
            : `${request.files.length} changed file(s) available as tabs${request.more ? ' (more files remain)' : ''}`
          return window.oyakata.answerCli(id, { ok: true, message })
        }
        const now = Date.now()
        const { reply } = applyCliRequest(current, sessionId, request, now)
        if (reply.ok) update((s) => applyCliRequest(s, sessionId, request, now).state)
        window.oyakata.answerCli(id, reply)
      }),
    [update],
  )
  // `oyakata session new`: who started a session lately (for the limit on how many), and the handler.
  const recentStarts = useRef<{ at: number; by: string }[]>([]).current
  const startFromCliRef = useRef<(request: SessionNewRequest, callerId: string) => Promise<CliReply>>(async () => ({ ok: false, message: 'oyakata: the app is still loading' }))
  /**
   * A session started from another (`oyakata session new`): checked against the rules (how many
   * lately, how loose), made in its folder (in a new worktree, or one there already), added as a
   * tab beside its caller without changing what is shown, unread, and started at once.
   */
  startFromCliRef.current = async (request, callerId) => {
    const current = stateRef.current
    if (!current) return { ok: false, message: 'oyakata: the app is still loading' }
    const caller = current.sessions.find((s) => s.id === callerId)
    if (!caller) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    const at = Date.now()
    const refusal = sessionNewRefusal(recentStarts, callerId, at)
    if (refusal) return { ok: false, message: refusal }
    // Counted at once, before anything is waited for, so requests sent together each see the
    // others; taken back when no session comes of it.
    const mark = { at, by: callerId }
    recentStarts.splice(0, recentStarts.length, ...recentStarts.filter((r) => at - r.at < 60_000), mark)
    let started = false
    try {
      // An agent read as ended leaves the shell it ran in: whatever runs the command there now
      // is not the agent (the shell itself also says so; see CLI_AGENT_ENDED_VAR).
      const asked = terminals.statusOf(callerId) === 'exited' ? { ...request, callerEnded: true as const } : request
      const reply = await startFromCli(asked, caller, current)
      started = reply.ok
      return reply
    } finally {
      const counted = recentStarts.indexOf(mark)
      if (!started && counted >= 0) recentStarts.splice(counted, 1)
    }
  }
  /** Makes and starts the session `oyakata session new` asked for, once it may (see startFromCliRef). */
  const startFromCli = async (request: SessionNewRequest, caller: Session, current: AppState): Promise<CliReply> => {
    const callerId = caller.id
    const vendor = request.agent
    // A report is typed into the caller: in a shell, it would run as a command.
    if (request.report && caller.vendor === 'shell') return { ok: false, message: 'oyakata: --report tells an agent; this session is a shell' }
    const problem = await startProblem(current.settings, vendor, request.cwd ?? caller.cwd, newSessionView(current.settings, vendor, request.view))
    if (problem) return { ok: false, message: 'oyakata: ' + problem }
    // What the project of the folder it works in starts its sessions with, as on the New session page.
    const base = request.cwd ?? caller.cwd
    const project = projectFolder({ cwd: base, worktree: (await window.oyakata.worktreeOf(base).catch(() => null)) ?? undefined })
    const defaults = newSessionDefaults(current.settings, vendor, project)
    // The agent there is not this computer's: which models it takes is not known here.
    if (!isHere(base) && (request.model !== undefined || request.effort !== undefined)) return { ok: false, message: 'oyakata: --model and --effort are for a folder on this computer; leave them out for one on another machine' }
    // It stays with the account of a caller of the same agent (see addStartedSession); another agent has the one last chosen for it in the project.
    const chosen = !isHere(base) ? undefined : vendor === caller.vendor ? caller.account : (projectAccount(current, vendor, project) ?? undefined)
    const account = chosen?.folder
    // Each agent's own default, as its settings set it: the caller's runs in it when none was
    // chosen, and the new one starts in it when the app passes none.
    const [callerDefault, startedDefault] = await Promise.all([
      window.oyakata.defaultPermission(caller.vendor, caller.cwd, caller.account?.folder),
      window.oyakata.defaultPermission(vendor, request.cwd ?? caller.cwd, account),
    ])
    const permission = sessionNewPermission(caller, request, defaults, { caller: callerDefault, started: startedDefault }, allowsSkippingPermissions(current.settings))
    if ('error' in permission) return { ok: false, message: permission.error }
    // A model or effort asked for is one the New session page offers, read as that page reads them.
    // The agent check may answer from a short saved list while the CLI's own is still being read
    // (renewing); a model only the CLI knows would be refused, so it is asked again, a few times.
    let list: Awaited<ReturnType<typeof window.oyakata.checkAgent>> | undefined
    if (request.model !== undefined || request.effort !== undefined) {
      for (let round = 0; round < 6; round++) {
        list = await window.oyakata.checkAgent(vendor, vendorCommand(current.settings, vendor), false, request.cwd ?? caller.cwd, false, account)
        if (!list.renewing) break
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    const options = sessionNewLaunch(request, defaults, list)
    if ('error' in options) return { ok: false, message: options.error }
    let cwd = request.cwd ?? caller.cwd
    // One given with --cwd was found there already; the caller's own may have gone since.
    if ((await window.oyakata.missingFolders([cwd])).length) return { ok: false, message: `oyakata: the folder is not there: ${cwd}` }
    let worktree: SessionWorktree | undefined
    let olderBase: string | undefined
    let emptySubmodules: EmptySubmodule[] | undefined
    let untrusted: string[] | undefined
    if (request.worktree === 'new') {
      const settings = stateRef.current?.settings
      const made = await makeWorktree(settings, cwd, { vendor, view: newSessionView(settings, vendor, request.view) }, {
        ...(request.worktreeName ? { name: request.worktreeName } : {}),
        ...(request.worktreeFrom ? { from: request.worktreeFrom } : {}),
      })
      if (!made.ok) return { ok: false, message: `oyakata: the worktree could not be made: ${whyNotMade(made)}` }
      worktree = worktreeMade(made)
      cwd = made.cwd
      olderBase = made.olderBase
      emptySubmodules = made.emptySubmodules
      untrusted = made.untrusted
    } else if (request.worktree) {
      const want = request.worktree
      const list = await window.oyakata.listWorktrees(cwd).catch(() => null)
      const found = list?.worktrees.find((w) => worktreeLabel(w) === want || (isFolderIn(want, w.path) && isFolderIn(w.path, want)))
      if (!list || !found) {
        const there = list?.worktrees.map((w) => worktreeLabel(w)).join(', ')
        return { ok: false, message: `oyakata: no worktree "${want}" in the repository of ${cwd}${there ? ` (there are: ${there})` : ''}` }
      }
      worktree = withWorktreesMadeWith({ root: list.root, path: found.path, branch: found.branch, existing: true, ...(found.name ? { name: found.name } : {}) }, (stateRef.current ?? current).sessions)
      cwd = found.path
    } else {
      // A folder in a worktree there already: kept as such, never deleted with the session.
      worktree = (await window.oyakata.worktreeOf(cwd).catch(() => null)) ?? undefined
    }
    // Decided again on the settings as they are now and the agent's own default where it runs: a worktree
    // is another folder, and the settings may have changed while all this was read.
    const ranIn = vendor === 'shell' ? {} : await window.oyakata.defaultPermission(vendor, cwd, account)
    // Everything else is taken now, after the last wait, from one state.
    const latest = stateRef.current ?? current
    const latestDefaults = newSessionDefaults(latest.settings, vendor, project)
    const finalPermission = sessionNewPermission(caller, request, latestDefaults, { caller: callerDefault, started: ranIn }, allowsSkippingPermissions(latest.settings))
    const finalOptions = sessionNewLaunch(request, latestDefaults, list)
    if ('error' in finalPermission || 'error' in finalOptions) {
      const refused = 'error' in finalPermission ? finalPermission.error : 'error' in finalOptions ? finalOptions.error : ''
      // A worktree made for this request is not left behind. Taken away without discarding anything: work
      // written in it since stays (and says so); the branch goes only if git finds it merged, so commits made on it stay.
      if (request.worktree === 'new' && worktree) {
        for (const tree of [...(worktree.others ?? []), worktree]) {
          const removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch)
          if (!removed.ok) return { ok: false, message: `${refused} (the worktree made for it is still there: ${tree.path})` }
          // Only the branch stays: git did not find it merged, so it holds commits (or something else is on it).
          if (removed.branch === 'kept-unmerged') return { ok: false, message: `${refused} (its branch ${tree.branch} was kept: it is not merged)` }
        }
      }
      return { ok: false, message: refused }
    }
    const launch = vendor === 'shell' ? undefined : { ...finalOptions.launch, ...(finalPermission.permission ? { permission: finalPermission.permission } : {}) }
    const view = newSessionView(latest.settings, vendor, request.view)
    // A bot's work goes beside its conversation, in its workbench's other pane.
    const input = { id: newId('s'), vendor, cwd, title: request.name, launch, worktree, now: Date.now(), view, apart: botConversations.current?.has(callerId) === true, split: request.split, account: chosen }
    const { session, shown } = addStartedSession(stateRef.current ?? current, callerId, input)
    update((s) => addStartedSession(s, callerId, input).state)
    if (olderBase) noteOlderBase(session.id, olderBase)
    noteEmptySubmodules(session.id, emptySubmodules)
    if (untrusted) noteUntrusted(session.id, untrusted)
    // Bold in the sidebar, but starting a session for an agent is not a reply to the person.
    window.oyakata.setUnread(session.id, true, true)
    if (request.worktree === 'new' && worktree) setUpWorktree(stateRef, update, session.id, worktree, request.cwd ?? caller.cwd)
    terminals.startHidden(session, request.replacedSeen)
    if (request.message) terminals.sendWhenReady(session.id, request.message, undefined, { vendor, attachments: [], source: 'session-new' })
    // Seen at once in the window (an unread tab and row); from elsewhere, said by the computer too.
    if (!document.hasFocus() && !projectMuted(latest.settings, session, window.oyakata.platform, knownPlace)) {
      window.oyakata.notify({ sessionId: session.id, title: t('{caller} started {title}', { caller: caller.title, title: session.title }), body: t('In {folder}', { folder: folderName(cwd) }) })
    }
    const mode = launch?.permission ? permissionChoices(vendor).find((c) => c.id === launch.permission)?.label : undefined
    const where = worktree ? (worktree.existing ? `, in the worktree ${worktreeLabel(worktree)}` : `, in a new worktree ${worktreeLabel(worktree)} (branch ${worktree.branch})`) : ''
    // What was asked for, by the name the app shows it by.
    const model = request.model && (findModel(list?.models ?? [], request.model)?.label ?? request.model)
    const how = [vendorById(vendor).label, accountSaid(latest.settings, vendor, session.account, cwd), model, request.effort && effortLabel(request.effort), mode].filter(Boolean).join(', ')
    const reports = request.report ? '; it tells this session each time it finishes a turn or waits for a person' : ''
    const place = !request.split || shown === 'pane' ? (request.split ? '; it is in a pane beside this session' : '') : shown === 'tab' ? `; it is a tab: the workbench has ${SPLIT_PANES_MAX} panes already` : '; it is in no pane: this session is on no workbench'
    const older = olderBase ? `; ${olderBase} could not be fetched, so the worktree starts from the copy fetched earlier` : ''
    const empty = emptySubmodules?.length ? `; submodules left empty: ${emptySubmodules.map((s) => `${s.path} (${s.reason})`).join(', ')}` : ''
    const without = untrusted ? `; no worktree in ${untrusted.join(', ')}, which the person has not trusted yet: what was added from there is worked on where it is` : ''
    return { ok: true, message: `Started "${session.title}" (${how}) in ${cwd}${where}${older}${empty}${without}${place}${finalPermission.note ? `; ${finalPermission.note}` : ''}${reports}`, started: session.id }
  }
}
