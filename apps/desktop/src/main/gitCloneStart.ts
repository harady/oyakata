// Git started for a clone (see gitClone.ts): its arguments as they are (never a shell), its standard
// input closed, and no question asked on a terminal (git's own, nor ssh's).

import { killTree } from '../shared/childEnd'
import { spawnHidden, spawnSyncHidden } from '../shared/hiddenChild'
import { sshWithoutQuestions } from './gitClone.ts'
import type { CloneStart } from './gitClone.ts'

/** The ssh command the person set in git's settings, if any. */
function configuredSsh(cwd: string): string | undefined {
  try {
    const r = spawnSyncHidden('git', ['config', '--get', 'core.sshCommand'], { cwd, encoding: 'utf8', timeout: 3000 })
    return r.status === 0 ? String(r.stdout) : undefined
  } catch {
    return undefined
  }
}

export const startGit: CloneStart = (args, cwd) => {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  const ssh = sshWithoutQuestions(env, configuredSsh(cwd))
  if (ssh) env.GIT_SSH_COMMAND = ssh
  const child = spawnHidden('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  return {
    onOutput: (listener) => {
      child.stdout?.on('data', (d: Buffer) => listener(String(d)))
      child.stderr?.on('data', (d: Buffer) => listener(String(d)))
    },
    onEnd: (listener) => {
      let ended = false
      child.on('error', (e) => { if (!ended) { ended = true; listener(null, e.message) } })
      child.on('close', (code) => { if (!ended) { ended = true; listener(code) } })
    },
    // Git and what it started (ssh), which hold its output open when left behind.
    kill: () => killTree(child),
  }
}
