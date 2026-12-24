// Another machine of a Unix kind for a check to run sessions on, and the ways to look at it: a
// distribution of WSL on Windows, when one is named (OYAKATA_E2E_WSL); on Linux and macOS this
// machine, with another home folder, behind a stand-in for `ssh` that runs what it is given in a shell here.

import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { tempFolder } from './testData.mjs'

/**
 * Null when there is none to check on, having said why.
 *
 * `terminal`: the check runs its stand-in in a terminal there. A terminal's shell takes the home the
 * machine's list of users gives, so on Linux and macOS that is the real one of whoever runs the check: its
 * files are written to, and an agent of theirs could be started. So only on a machine thrown
 * away after the run, which says so with OYAKATA_E2E_OWN_HOME=1.
 *
 * - `run(program, ...args)` runs a program there, and gives what it printed;
 * - `write(path, text)` writes a file there that can be run;
 * - `home` is the home folder there, whose `.local/bin` is on the PATH of a login shell only;
 * - `place(path)` is a folder there as a session's folder names it;
 * - `name` is what the app calls the machine;
 * - `system` is what `process.platform` is there;
 * - `env` is what the app is started with to reach it, over this process's own environment.
 */
export function unixThere({ terminal = false } = {}) {
  const none = (why) => (console.log(`skipped: ${why}`), null)
  if (process.platform === 'win32') return process.env.OYAKATA_E2E_WSL ? inWsl(process.env.OYAKATA_E2E_WSL) : none('no distribution of WSL named (OYAKATA_E2E_WSL)')
  const { username, homedir, shell } = userInfo()
  // Another's startup files are not known here, and without them an agent of the person's own could be found.
  if (!['bash', 'zsh'].includes(basename(shell ?? ''))) return none('it needs bash or zsh as the shell of whoever runs it')
  if (terminal && process.env.OYAKATA_E2E_OWN_HOME !== '1') return none('it writes to the home folder: only on a machine thrown away after it (OYAKATA_E2E_OWN_HOME=1)')
  const root = realpathSync(tempFolder('there-'))
  const own = join(root, 'home')
  const home = terminal ? homedir : join(root, 'there')
  const bin = join(root, 'bin')
  for (const folder of [join(own, '.ssh'), home, bin]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(own, '.ssh', 'config'), 'Host dev-box\n  User me\n')
  // Opened on a Mac, the app takes its PATH from the person's shell, whose startup files there put the system's own first.
  for (const file of ['.bash_profile', '.zprofile']) {
    writeFileSync(join(own, file), `PATH='${bin}':$PATH\n`)
    writeFileSync(join(home, file), 'PATH=$HOME/.local/bin:$PATH\n')
  }
  // As a server for SSH starts a program: with nothing of this computer's environment.
  const env = { HOME: home, USER: username, LOGNAME: username, SHELL: shell, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }
  const given = Object.entries(env).map(([name, value]) => `${name}='${value}'`).join(' ')
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\ncd '${home}' && exec env -i ${given} /bin/sh -c "$last"\n`, { mode: 0o755 })
  return {
    run: (program, ...args) => execFileSync(program, args, { encoding: 'utf8', cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
    write: (path, text) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
      chmodSync(path, 0o755)
    },
    home,
    place: (path) => `ssh://dev-box${path}`,
    name: 'dev-box',
    system: process.platform,
    env: { HOME: own, PATH: `${bin}${delimiter}${process.env.PATH}` },
  }
}

function inWsl(distribution) {
  const env = { ...process.env, WSL_UTF8: '1' }
  // --exec: not through the shell there, which would read $1 itself.
  const there = (args, options) => execFileSync('wsl.exe', ['-d', distribution, '--exec', ...args], { encoding: 'utf8', env, windowsHide: true, ...options })
  const run = (...args) => there(args, { stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  return {
    run,
    write: (path, text) => void there(['sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod +x "$1"', 'sh', path], { input: text, stdio: ['pipe', 'pipe', 'pipe'] }),
    home: run('sh', '-c', 'printf %s "$HOME"'),
    place: (path) => `wsl://${distribution}${path}`,
    name: distribution,
    system: 'linux',
    env: {},
  }
}
