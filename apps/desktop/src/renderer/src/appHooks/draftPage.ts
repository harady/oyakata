// What is chosen and pressed on the New session page (see newSession.tsx): the agent, the folder, the
// options and the account of the draft it shows, its start, and the steps that set an agent up.

import type { RefObject } from 'react'
import {
  defaultVendor,
  isHere,
  newId,
  newSessionDefaults,
  offeredAccount,
  permissionAfterFolderPick,
  placePlatform,
  removeSession,
  setupLine,
  shellBeside,
  updateDraft,
  updateSettings,
  vendorAccounts,
  vendorById,
  vendorCommand,
  windowsTerminalLine,
  worktreeRemembered,
  type AgentReadiness,
  type AppState,
  type LaunchOptions,
  type Session,
  type SetupStep,
  type VendorAccount,
  type VendorId,
} from '@oyakata/core'
import { t } from '../i18n'
import type { DraftWorktreeAttempt } from '../newSession'
import { hasNewSessionReference, newSessionLink } from '../newSessionKept'
import { doneSetups, noteSetup, sessionsInSight, settleSetup } from '../setupTerminals'
import { shownWords } from '../../../shared/shownText'
import * as terminals from '../terminalPool'
import { createDraftStart } from './draftStart'
import { linkLaunch } from './openSessionLink'
import { createStartTogether } from './startTogether'

export function createDraftPage(ctx: {
  state: AppState
  stateRef: RefObject<AppState | null>
  update: (fn: (s: AppState) => AppState) => void
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  keepWorktreeAttempt: (id: string, attempt?: DraftWorktreeAttempt) => void
  /** The pane the keyboard's commands go to. */
  focusPane: (paneId: string) => void
  archiveSessions: (sessions: Session[]) => void
  /** The workbenches other windows show. */
  elsewhere: ReadonlySet<string>
}) {
  const { state, stateRef, update, worktreeAttempts, keepWorktreeAttempt, focusPane, archiveSessions, elsewhere } = ctx
  return {
    onDraftVendor: (session: Session, vendor: VendorId) =>
      update((s) => updateDraft(s, session.id, { vendor, launch: newSessionLink(session.id) ? linkLaunch(s, vendor, session.cwd) : newSessionDefaults(s.settings, vendor, session.cwd) })),
    onSetDefaultAgent: (vendor: VendorId) => update((s) => updateSettings(s, { defaultVendor: vendor })),
    // A folder with a remembered permission mode replaces the page's; with none, a mode already
    // picked on the page stays. The model and effort stay either way.
    // The folder left is the draft's own current one, not the page's last render: two quick picks compare right.
    // The worktree is on or off as the last session started in that folder had it.
    onDraftFolder: (session: Session, cwd: string) =>
      update((s) => {
        const draft = s.sessions.find((x) => x.id === session.id)
        const useWorktree = worktreeRemembered(s.settings, cwd)
        // Neither the folder's agent nor its permission mode comes to a link's page.
        if (newSessionLink(session.id)) return updateDraft(s, session.id, { cwd, useWorktree })
        // Agent, model and effort still as the folder left set them (nothing picked on the page) follow the new folder's project.
        const left = draft?.cwd
        const same = (a?: string, b?: string) => (a ?? '') === (b ?? '')
        if (left && draft && draft.vendor === defaultVendor(s.settings, left)) {
          const was = newSessionDefaults(s.settings, draft.vendor, left)
          const held = draft.launch
          if (same(held?.model, was.model) && same(held?.effort, was.effort) && same(held?.permission, was.permission)) {
            const vendor = defaultVendor(s.settings, cwd)
            if (vendor === 'shell' && hasNewSessionReference(session.id)) return updateDraft(s, session.id, { cwd, useWorktree })
            return updateDraft(s, session.id, { cwd, useWorktree, vendor, launch: newSessionDefaults(s.settings, vendor, cwd) })
          }
        }
        const pick = permissionAfterFolderPick(s.settings, session.vendor, draft?.cwd, cwd, draft?.launch?.permission)
        if (!pick) return updateDraft(s, session.id, { cwd, useWorktree })
        return updateDraft(s, session.id, { cwd, useWorktree, launch: { ...draft?.launch, permission: pick.permission } })
      }),
    onDraftOptions: (session: Session, launch: LaunchOptions) => update((s) => updateDraft(s, session.id, { launch })),
    onDraftAccount: (session: Session, account: VendorAccount | null) => update((s) => updateDraft(s, session.id, { account })),
    accountsFor: (vendor: VendorId) => vendorAccounts(state.settings, vendor),
    offeredAccountIn: (vendor: VendorId, cwd: string) => offeredAccount(state, vendor, cwd),
    onDraftWorktree: (session: Session, on: boolean) => update((s) => updateDraft(s, session.id, { useWorktree: on })),
    onDraftStart: createDraftStart({ stateRef, update, worktreeAttempts, keepWorktreeAttempt }),
    onDraftStartTogether: createStartTogether({ stateRef, update, worktreeAttempts, keepWorktreeAttempt, focusPane }),
    onDraftCancel: (session: Session) => update((s) => removeSession(s, session.id)),
    // A step of setting the agent up, in a terminal tab beside the page: typed, never entered.
    onDraftSetup: async (session: Session, step: SetupStep) => {
      // On another machine the terminal is there, by the agent's usual name: a command set in the settings is of this computer.
      const there = session.cwd !== '' && !isHere(session.cwd)
      const wanted = setupLine(session.vendor, step, placePlatform(session.cwd, window.oyakata.platform), there ? vendorById(session.vendor).command : vendorCommand(stateRef.current?.settings, session.vendor))
      if (!wanted) return
      const onWindows = !there && window.oyakata.platform === 'win32'
      const { line, windowsShell: itsShell } = onWindows ? windowsTerminalLine(wanted) : { line: wanted }
      const cwd = session.cwd || (await window.oyakata.homeFolder())
      const id = newId('s')
      const agent = vendorById(session.vendor).label
      const titles = { install: t('Install {agent}', { agent }), 'sign-in': session.account ? t('Sign in to {agent} ({account})', { agent, account: shownWords(session.account.name) }) : t('Sign in to {agent}', { agent }), update: t('Update {agent}', { agent }) }
      const title = titles[step]
      // The Windows installers are PowerShell commands, whatever shell is set.
      const windowsShell = step === 'install' && onWindows ? ('powershell' as const) : itsShell
      if (step !== 'update') noteSetup(id, session, step)
      update((s) => shellBeside(s, session.id, { id, title, cwd, windowsShell, asTab: true, setup: true, ofAgent: true })?.state ?? s)
      terminals.typeWhenReady(id, line)
      setTimeout(() => terminals.focusSession(id), 0)
    },
    // The step worked: its terminal is archived, once only, when it is out of sight and back at its prompt. Any other stays, with what it printed.
    onDraftAgentFound: (session: Session, readiness: AgentReadiness) => {
      const now = stateRef.current
      if (!now) return
      const shown = sessionsInSight(now, elsewhere)
      const done = doneSetups(session, readiness).filter((id) => !shown.has(id) && !terminals.terminalInWindow(id) && terminals.backAtPrompt(id))
      const sessions = now.sessions.filter((s) => done.includes(s.id) && !s.archived)
      if (!sessions.length) return
      for (const { id } of sessions) settleSetup(id)
      archiveSessions(sessions)
    },
    // A command to reach another machine, in a terminal tab beside the page: typed, never entered.
    onDraftTerminal: async (session: Session, title: string, line: string) => {
      const id = newId('s')
      const cwd = await window.oyakata.homeFolder()
      update((s) => shellBeside(s, session.id, { id, title, cwd, asTab: true, setup: true })?.state ?? s)
      terminals.typeWhenReady(id, line)
      setTimeout(() => terminals.focusSession(id), 0)
    },
  }
}
