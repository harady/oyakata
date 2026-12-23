// The other machine of a check, whichever this computer can have: a distribution of WSL
// (OYAKATA_E2E_WSL), a Windows machine by its name in ~/.ssh/config, or on Linux this one with
// another home folder, behind a stand-in for `ssh` that runs what it is given in a shell here.
// Null when there is none.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { tempFolder } from './testData.mjs'

const word = (text) => `'${String(text).replaceAll("'", `'\\''`)}'`
const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', env: { ...process.env, WSL_UTF8: '1' }, maxBuffer: 1e8, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/**
 * Makes a link to a folder: `link <folder> <path>`, for a script of `bash` below. On Windows a
 * junction, which anyone may make.
 */
export const LINK = `link() { case "$(uname -s)" in MINGW*|MSYS*) powershell.exe -NoProfile -Command "\\$null = New-Item -ItemType Junction -Path '$2' -Target '$1'" ;; *) ln -s "$1" "$2" ;; esac; }\n`

/**
 * - `machine` and `place(path)`: as the app names it, and a folder there.
 * - `bash(script, ...args)`: runs a script there as its user, on Windows with the shell git brings; what it prints.
 * - `lines(app)`: the processes that connect that app to it; none once it is closed.
 * - `cut(app)`: ends those and has it out of reach, until what it gives is called.
 */
export function farMachine(windowsHost) {
  const windows = process.platform === 'win32'
  const distribution = windows && !windowsHost ? process.env.OYAKATA_E2E_WSL || null : null
  if (windows && !distribution && !windowsHost) return null
  if (!windows && process.platform !== 'linux') return null
  if (!windows) return standIn()

  const name = distribution ?? windowsHost
  const kind = distribution ? 'wsl' : 'ssh'
  const lines = async (app) => {
    // Its own number: what Playwright starts is a shell around it.
    const pid = await app.evaluate(() => process.pid).catch(() => null)
    return pid === null ? [] : run('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} and Name='${kind}.exe'" | Where-Object CommandLine -Match 'oyakata' | ForEach-Object ProcessId`]).split(/\s+/).filter(Boolean).map(Number)
  }
  return {
    machine: { kind, name },
    place: (path) => `${kind}://${name}${path.startsWith('/') ? '' : '/'}${path}`,
    env: {},
    bash: distribution
      ? (script, ...args) => run('wsl.exe', ['-d', distribution, '--exec', 'bash', '-c', script, 'bash', ...args])
      : (script, ...args) => {
          // Packed in letters twice: for that server's shell, and for PowerShell, which takes the quotes out of what it hands on.
          const packed = Buffer.from(`set -- ${args.map(word).join(' ')}\n${script}`).toString('base64')
          const start = `$ProgressPreference = 'SilentlyContinue'; $git = Split-Path (Split-Path (Get-Command git).Source); & "$git\\bin\\bash.exe" -c 'echo ${packed} | base64 -d | bash'; exit $LASTEXITCODE`
          return run('ssh', ['-o', 'BatchMode=yes', name, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(start, 'utf16le').toString('base64')])
        },
    lines,
    async cut(app) {
      // The program that connects is not found any more, by this app alone.
      const nowhere = tempFolder('nowhere-')
      await app.evaluate((_, nowhere) => {
        globalThis.reached = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
        Object.assign(process.env, { PATH: nowhere, SystemRoot: nowhere })
      }, nowhere)
      const connected = await lines(app)
      if (!connected.length) throw new Error('nothing connects the app to that machine')
      for (const pid of connected) process.kill(pid)
      return () => app.evaluate(() => void Object.assign(process.env, globalThis.reached))
    },
  }
}

function standIn() {
  const root = realpathSync(tempFolder('far-machine-'))
  const [home, there, bin, down] = ['home', 'there', 'bin', 'down'].map((name) => join(root, name))
  for (const folder of [join(home, '.ssh'), there, bin]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\nif [ -e '${down}' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
  /** What runs on that machine for the app. */
  const lines = async (_app, word = '') => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map(Number).filter((pid) => {
    try {
      const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      return line.includes(`${there}/.oyakata/`) && line.includes(word)
    } catch {
      return false
    }
  })
  return {
    machine: { kind: 'ssh', name: 'dev-box' },
    place: (path) => `ssh://dev-box${path}`,
    env: { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` },
    bash: (script, ...args) => execFileSync('bash', ['-c', script, 'bash', ...args], { encoding: 'utf8', env: { ...process.env, HOME: there }, stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
    lines,
    async cut() {
      writeFileSync(down, '')
      for (const pid of await lines(null, 'far.js')) process.kill(pid, 'SIGKILL')
      return () => rmSync(down)
    },
  }
}
