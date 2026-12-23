// What keeps a distribution of WSL running while the session host in it does (src/main/wslHold.ts).

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { holdOpen, WAIT_FOR_HOST } = await import('./main/wslHold.ts')

test('only a distribution of WSL is held, by the process its host runs as', () => {
  const started: string[] = []
  const start = (command: string) => {
    started.push(command)
    return { on: () => undefined, unref: () => undefined } as never
  }
  holdOpen({ kind: 'ssh', name: 'box' }, 42, start)
  holdOpen({ kind: 'wsl', name: 'Ubuntu' }, 1, start)
  holdOpen({ kind: 'wsl', name: 'Ubuntu' }, Number.NaN, start)
  // No name WSL takes, and cmd.exe would read more in it.
  for (const name of ['a%b', 'a^b', 'a(b', '-d', '']) holdOpen({ kind: 'wsl', name }, 42, start)
  assert.equal(started.length, 0)
  holdOpen({ kind: 'wsl', name: 'Ubuntu-24.04' }, 42, start)
  assert.deepEqual(started, [`/d /s /c "start "" /b "%SystemRoot%\\System32\\wsl.exe" -d Ubuntu-24.04 --exec sh -c "${WAIT_FOR_HOST}" sh 42"`])
  // Read by cmd.exe in double quotes.
  assert.doesNotMatch(WAIT_FOR_HOST, /["%\r\n]/)
})

test('it waits until the host has ended, once for each host', { skip: process.platform !== 'linux' && 'for a Linux shell', timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-hold-'))
  mkdirSync(join(home, '.oyakata'))
  const host = spawn('sleep', ['60'])
  const wait = () => spawn('sh', ['-c', WAIT_FOR_HOST, 'sh', String(host.pid)], { env: { PATH: process.env.PATH, HOME: home }, stdio: 'ignore' })
  const first = wait()
  try {
    const file = join(home, '.oyakata', `waiting-${host.pid}`)
    while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20))
    await new Promise((done) => setTimeout(done, 300))
    // Asked for again: one waits already.
    const [code] = await once(wait(), 'exit')
    assert.equal(code, 0)
    assert.equal(first.exitCode, null)
    host.kill()
    await once(first, 'exit')
    assert.equal(existsSync(file), false)
  } finally {
    host.kill()
    first.kill()
    rmSync(home, { recursive: true, force: true })
  }
})
