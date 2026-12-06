import type { RefObject } from 'react'
import { newId, setupLaunch, shellBeside, shellLaunch, worktreeSetup, type AppState, type SessionWorktree } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { t } from '../i18n'

// A new worktree's setup command, when its project has one: run in a shell beside the session
// that works there (see terminals.runSetup).
export function setUpWorktree(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void, sessionId: string, tree: SessionWorktree, from?: string) {
  const settings = stateRef.current?.settings
  const setup = worktreeSetup(settings, from ? [tree.root, from] : [tree.root], window.oyakata.platform)
  if (!setup) return
  const shellId = newId('s')
  const launch = setupLaunch(setup.command, window.oyakata.platform, shellLaunch(settings))
  terminals.runSetup(sessionId, shellId, { ...launch, worktree: tree }, setup.wait === true)
  update((s) => shellBeside(s, sessionId, { title: t('Setup: {branch}', { branch: tree.branch }), id: shellId })?.state ?? s)
}
