// What a session on another machine needs there (src/main/farSession.ts), with a stand-in for the
// machine. e2e/far-host.e2e.mjs does it whole, on Linux.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { KEEP_FILES, SAY_ENV, farEnv, keepFarFilesOf, putFarFiles, readFarEnv } = await import('./main/farSession.ts')
type StartFar = import('./main/farParts.ts').StartFar

test('what the machine is told to run passes through any shell inside single quotes', () => {
  for (const text of [SAY_ENV, KEEP_FILES]) assert.doesNotMatch(text, /['\\!\r\n]/)
})

const said = (shell: string[] | null, plain: string[]) =>
  `${shell ? `Welcome!\n\noyakata env shell\n${shell.map((v) => `${v}\0`).join('')}\noyakata env end\n` : 'sh: no such shell\n'}\noyakata env plain\n${plain.map((v) => `${v}\0`).join('')}\noyakata env end\n`

test("the person's shell's environment is taken, without what goes with the shell and the connection", () => {
  const env = readFarEnv(
    said(
      ['PATH=/home/me/.local/bin:/usr/bin', 'HOME=/home/me', 'NOTE=two\nlines=here', 'EMPTY=', 'SHLVL=1', 'PWD=/home/me', 'SSH_CONNECTION=1 2 3 4', 'SSH_AUTH_SOCK=/tmp/ssh-x/agent.1', '_=/usr/bin/env'],
      ['PATH=/usr/bin', 'SSH_CONNECTION=1 2 3 4', 'SSH_AUTH_SOCK=/tmp/ssh-x/agent.1'],
    ),
  )
  assert.deepEqual(env, { PATH: '/home/me/.local/bin:/usr/bin', HOME: '/home/me', NOTE: 'two\nlines=here', EMPTY: '' })
  // An agent for SSH keys that the startup files set is the person's own.
  assert.equal(readFarEnv(said(['PATH=/bin', 'SSH_AUTH_SOCK=/run/user/1/keys'], ['PATH=/bin', 'SSH_CONNECTION=1 2 3 4', 'SSH_AUTH_SOCK=/tmp/ssh-x/agent.1']))?.SSH_AUTH_SOCK, '/run/user/1/keys')
})

test('a shell that does not start leaves the plain environment, and nothing leaves none', () => {
  assert.deepEqual(readFarEnv(said(null, ['PATH=/usr/bin', 'HOME=/home/me'])), { PATH: '/usr/bin', HOME: '/home/me' })
  assert.equal(readFarEnv('This account is not available.'), null)
})

/** Programs started here, in place of the machine. */
const here = (env = process.env): StartFar => ([file, ...args]) => {
  const child = spawn(file!, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  return { input: child.stdin, output: child.stdout, errors: child.stderr, ended: new Promise((done) => child.on('close', (code) => done({ code }))), stop: () => void child.kill() }
}

test('startup files that never end are given up, and the plain environment taken', { skip: process.platform === 'win32' && 'for a Unix shell', timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-far-home-'))
  try {
    for (const name of ['.bash_profile', '.zprofile', '.profile']) writeFileSync(join(home, name), 'sleep 300\n')
    const env = await farEnv(here({ PATH: process.env.PATH, HOME: home, NOTE: 'plain' }), { node: process.execPath }, 1000)
    assert.equal(env.NOTE, 'plain')
    assert.equal(env.HOME, home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("sessions' files are written for their user only, and go with the sessions", async () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-far-files-')).replaceAll('\\', '/')
  const start = here()
  const far = { node: process.execPath, data }
  try {
    const folder = await putFarFiles(start, far, 'one', { 'settings.json': { text: '{"a":"é"}' }, 'relay.sh': { text: '#!/bin/sh\n', run: true } })
    assert.equal(folder, `${data}/sessions/one`)
    assert.deepEqual(readdirSync(folder).sort(), ['relay.sh', 'settings.json'])
    assert.equal(readFileSync(join(folder, 'settings.json'), 'utf8'), '{"a":"é"}')
    if (process.platform !== 'win32') {
      assert.equal(statSync(folder).mode & 0o777, 0o700)
      assert.equal(statSync(join(folder, 'settings.json')).mode & 0o777, 0o600)
      assert.equal(statSync(join(folder, 'relay.sh')).mode & 0o777, 0o700)
    }
    await putFarFiles(start, far, 'one', { 'settings.json': { text: 'again' } })
    assert.equal(readFileSync(join(folder, 'settings.json'), 'utf8'), 'again')
    await putFarFiles(start, far, 'two', {})
    await keepFarFilesOf(start, far, ['two', 'three'])
    assert.equal(existsSync(folder), false)
    assert.deepEqual(readdirSync(join(data, 'sessions')), ['two'])
    for (const name of ['../out', 'a/b', '.hidden', '']) await assert.rejects(putFarFiles(start, far, 'one', { [name]: { text: '' } }), /Not a file's name/)
    await assert.rejects(putFarFiles(start, far, '..', {}), /Not a file's name/)
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})
