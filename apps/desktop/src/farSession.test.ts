// What a session on another machine needs there (src/main/farSession.ts), with this computer in
// place of the machine. e2e/far-host.e2e.mjs does it whole, on Linux.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { farEnv, farFolders, keepFarFilesOf, putFarFiles, sessionEnvOf } = await import('./main/farSession.ts')
type StartFar = import('./main/farParts.ts').StartFar

/** The helper as it is written, started by the Node the tests run on. */
const loader = `import { loadAsBuilt } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'mainImports.ts')).href)}; loadAsBuilt()`
const helper = [process.execPath, '--no-warnings', '--import', `data:text/javascript,${encodeURIComponent(loader)}`, join(import.meta.dirname, 'host', 'far.ts')]
const here = (env = process.env): StartFar => ([file, ...args]) => {
  const child = spawn(file!, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  return { input: child.stdin, output: child.stdout, errors: child.stderr, ended: new Promise((done) => child.on('close', (code) => done({ code }))), stop: () => void child.kill() }
}

test("the person's shell's environment is taken, without what goes with the connection", () => {
  const plain = { PATH: '/usr/bin', SSH_CONNECTION: '1 2 3 4', SSH_AUTH_SOCK: '/tmp/ssh-x/agent.1' }
  const shell = { PATH: '/home/me/.local/bin:/usr/bin', HOME: '/home/me', TERM: 'dumb', SSH_CONNECTION: '1 2 3 4', SSH_AUTH_SOCK: '/tmp/ssh-x/agent.1' }
  assert.deepEqual(sessionEnvOf({ plain, shell }), { PATH: '/home/me/.local/bin:/usr/bin', HOME: '/home/me' })
  // An agent for SSH keys that the startup files set is the person's own.
  assert.equal(sessionEnvOf({ plain, shell: { ...shell, SSH_AUTH_SOCK: '/run/user/1/keys' } }).SSH_AUTH_SOCK, '/run/user/1/keys')
  assert.deepEqual(sessionEnvOf({ plain, shell: null }), { PATH: '/usr/bin' })
})

test('startup files that never end are given up, and the plain environment taken', { skip: process.platform === 'win32' && 'for a Unix shell', timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-far-home-'))
  try {
    for (const name of ['.bash_profile', '.zprofile', '.profile']) writeFileSync(join(home, name), 'sleep 300\n')
    const env = await farEnv(here({ PATH: process.env.PATH, HOME: home, NOTE: 'plain' }), { helper }, 1000)
    assert.equal(env.NOTE, 'plain')
    assert.equal(env.HOME, home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('a folder there is told with those in it, or why it is not', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-far-folders-')))
  const start = here({ ...process.env, HOME: home, USERPROFILE: home })
  try {
    for (const name of ['b', 'A', 'app 10', 'app 2/.git', '.hidden']) mkdirSync(join(home, name), { recursive: true })
    writeFileSync(join(home, 'file'), '')
    const top = await farFolders(start, { helper })
    assert.deepEqual(top, { path: home, git: false, folders: [{ name: 'A', git: false }, { name: 'app 2', git: true }, { name: 'app 10', git: false }, { name: 'b', git: false }] })
    assert.deepEqual(await farFolders(start, { helper }, '~/app 2'), { path: join(home, 'app 2'), git: true, folders: [] })
    assert.deepEqual(await farFolders(start, { helper }, join(home, 'none')), { problem: 'missing' })
    assert.deepEqual(await farFolders(start, { helper }, join(home, 'file')), { problem: 'missing' })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("sessions' files are written for their user only, and go with the sessions", async () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-far-files-')).replaceAll('\\', '/')
  const start = here()
  const far = { helper, data }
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
    // What went wrong there is what is told.
    writeFileSync(join(data, 'taken'), '')
    await assert.rejects(putFarFiles(start, { helper, data: `${data}/taken` }, 'one', {}), /oyakata: E/)
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})
