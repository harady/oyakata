import type { RefObject } from 'react'
import { isHere, newId, setupLaunch, shellBeside, shellLaunch, worktreeSetup, type AppState, type SessionWorktree } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { t } from '../i18n'

type Update = (fn: (s: AppState) => AppState) => void

// A new worktree's setup command, when its project has one: run in a shell beside the session
// that works there (see terminals.runSetup). The one typed in the settings is used when there is
// one; else the repository's own (oyakata.yaml), once the person has seen and allowed it.
export function setUpWorktree(stateRef: RefObject<AppState | null>, update: Update, sessionId: string, tree: SessionWorktree, from?: string) {
  const settings = stateRef.current?.settings
  const setup = worktreeSetup(settings, from ? [tree.root, from] : [tree.root], window.oyakata.platform)
  if (setup) return runInShell(stateRef, update, sessionId, tree, setup.command, setup.wait === true)
  terminals.holdForSetup(sessionId, tree, from)
  void window.oyakata.repoSetup(tree.root).catch(() => null).then((found) => {
    if (!found) return terminals.startWithoutSetup(sessionId)
    // The agent waits for a command the repository asks for: it is what the worktree needs.
    const run = () => runInShell(stateRef, update, sessionId, tree, found.command, true)
    if (found.allowed) return run()
    terminals.askSetup(sessionId, found.command, () => {
      void window.oyakata.allowRepoSetup(tree.root, found.hash)
      run()
    })
  })
}

function runInShell(stateRef: RefObject<AppState | null>, update: Update, sessionId: string, tree: SessionWorktree, command: string, wait: boolean) {
  const shellId = newId('s')
  const launch = setupLaunch(command, window.oyakata.platform, shellLaunch(stateRef.current?.settings))
  // On another machine the shell chosen for this one says nothing: it runs in the person's own there.
  terminals.runSetup(sessionId, shellId, { ...launch, worktree: tree, ...(isHere(tree.root) ? {} : { command }) }, wait)
  update((s) => shellBeside(s, sessionId, { title: t('Setup: {branch}', { branch: tree.branch }), id: shellId })?.state ?? s)
}
