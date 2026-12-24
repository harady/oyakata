import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endTreesWithoutTaskkill, killTree, killTreesSync, withDeadline } from './shared/childEnd.ts'
import { spawnHidden } from './shared/hiddenChild.ts'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const until = async (ok: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (ok()) return true
  return ok()
}

// A program that starts another, says its number, and waits: as a shell or an npm shim does. On
// Windows, Node itself would end the one it started with it (libuv keeps its children in a job),
// which PowerShell or cmd.exe do not: `detached` keeps it out of that, as theirs are.
const parent = `
const { spawn } = require('node:child_process')
const kid = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true, detached: process.platform === 'win32' })
process.stdout.write(String(kid.pid) + '\\n')
setTimeout(() => {}, 60000)
`

test('ending a program ends what it started too', async () => {
  // Elsewhere than Windows the tree is its process group, so it is started as one.
  const child = spawnHidden(process.execPath, ['-e', parent], { stdio: ['ignore', 'pipe', 'ignore'], detached: process.platform !== 'win32' })
  const kid = await new Promise<number>((resolve) => child.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))))
  let leftKid = true
  try {
    assert.ok(alive(kid))
    const ended = new Promise((r) => child.once('exit', r))
    killTree(child, { group: true })
    await ended
    leftKid = !(await until(() => !alive(kid), 10_000))
    assert.equal(leftKid, false, 'the program it started is left running')
  } finally {
    if (leftKid && alive(kid)) process.kill(kid, 'SIGKILL')
  }
})

test('so does ending it on Windows where taskkill is refused, and no other program', { skip: process.platform !== 'win32' && 'for Windows', timeout: 60_000 }, async () => {
  const start = async () => {
    const child = spawnHidden(process.execPath, ['-e', parent], { stdio: ['ignore', 'pipe', 'ignore'] })
    const kid = await new Promise<number>((resolve) => child.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))))
    return { pid: child.pid!, kid }
  }
  const [one, other] = [await start(), await start()]
  try {
    assert.equal(endTreesWithoutTaskkill([other.kid]), true)
    assert.ok(alive(other.pid) && alive(other.kid), 'a program this one did not start was ended')
    assert.equal(endTreesWithoutTaskkill([one.pid]), true)
    assert.equal(await until(() => !alive(one.pid) && !alive(one.kid), 5_000), true, 'one of them is left running')
    assert.ok(alive(other.pid) && alive(other.kid), 'another program was ended')
  } finally {
    for (const pid of [one.pid, one.kid, other.pid, other.kid]) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

test('a program that has ended is not looked for again', async () => {
  const child = spawnHidden(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
  await new Promise((r) => child.once('exit', r))
  // Nothing to end, and nothing thrown.
  killTree(child)
  killTree(child, { group: true, signal: 'SIGTERM' })
})

test('a deadline stops only what does not end in time', async () => {
  let stopped = 0
  const late = withDeadline(50, () => stopped++)
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(late.timedOut(), true)
  assert.equal(stopped, 1)
  late.cancel()

  const early = withDeadline(50, () => stopped++)
  early.cancel()
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(early.timedOut(), false)
  assert.equal(stopped, 1)
})

// A shell with job control puts what it runs in the background in a group of its own, in the
// session it leads: ending the shell's group leaves it (as a terminal's shell does). Found by session on Linux.
const sessions = { skip: process.platform !== 'linux' ? 'sessions are found by number on Linux only' : false }

const startShell = async (script: string) => {
  const shell = spawnHidden('bash', ['-c', script], { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let text = ''
  let errors = ''
  shell.stdout!.on('data', (d: Buffer) => (text += String(d)))
  shell.stderr!.on('data', (d: Buffer) => (errors += String(d)))
  await until(() => text.split('\n').filter(Boolean).length >= 2, 10_000)
  const jobs = text.split('\n').filter(Boolean).map(Number)
  if (jobs.length < 2) {
    process.kill(-shell.pid!, 'SIGKILL')
    assert.fail(`the shell told ${JSON.stringify(text)}, and said ${JSON.stringify(errors)}`)
  }
  return { shell, pid: shell.pid!, jobs }
}

test('ending a terminal ends what its shell ran in the background, and only that session', sessions, async () => {
  // The first job stays in the shell's session (a group of its own); the second leaves it (setsid).
  const { pid, jobs } = await startShell(`set -m; sh -c 'echo $$; exec sleep 300' & sleep 0.3; setsid sh -c 'echo $$; exec sleep 300' & wait`)
  const [inSession, outOfSession] = jobs as [number, number]
  try {
    assert.ok(alive(inSession) && alive(outOfSession))
    killTreesSync([pid])
    assert.equal(await until(() => !alive(inSession), 10_000), true, 'the job it ran in the background is left running')
    assert.equal(alive(outOfSession), true, 'a program that left the session was ended')
  } finally {
    for (const n of [inSession, outOfSession, pid]) if (alive(n)) process.kill(n, 'SIGKILL')
  }
})
