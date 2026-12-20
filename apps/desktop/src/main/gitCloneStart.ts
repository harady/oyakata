// Git started for a clone (see gitClone.ts): its arguments as they are (never a shell), its standard
// input closed, and no question asked on a terminal.

import { spawnHidden } from '../shared/hiddenChild'
import type { CloneStart } from './gitClone.ts'

export const startGit: CloneStart = (args, cwd) => {
  const child = spawnHidden('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, stdio: ['ignore', 'pipe', 'pipe'] })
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
    kill: () => { child.kill() },
  }
}
