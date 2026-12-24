// Input given whole to a command run out of sight (a question for another vendor's agent) must not be
// readable by another user account: on Windows it goes through a file in the user's own profile, never
// through a pipe, which every account may open for reading. See main/hiddenRun.ts.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runHidden } from './main/hiddenRun.ts'

const windows = process.platform === 'win32'
/** What a shell or a command line would change, were the input to pass through one. */
const question = '日本語の "question" & %PATH% $HOME | > <\nsecond line\n'

/** A stand-in command: says what it read, the pipes of the run, and the file it read from. */
const standIn = `
import { readdirSync } from 'node:fs'
let read = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => (read += d))
process.stdin.on('end', () => {
  const pipes = process.platform === 'win32' ? readdirSync('\\\\\\\\.\\\\pipe\\\\').filter((n) => n.startsWith('oyakata-run-' + process.argv[2] + '-')) : []
  process.stdout.write(JSON.stringify({ read, pipes, file: process.env.OYAKATA_STDIN_FILE ?? null }))
  if (process.argv[3] === 'stay') setInterval(() => {}, 1000)
})
`

function standInFolder(): { folder: string; line: (...args: string[]) => string } {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-test-'))
  const script = join(folder, 'stand-in.mjs')
  writeFileSync(script, standIn)
  return { folder, line: (...args) => `"${process.execPath}" "${script}" ${process.pid} ${args.join(' ')}` }
}

/**
 * The accounts a file's permissions name, as their identifiers (the same in every language). Read
 * without `Get-Acl`: started under PowerShell 7, whose module path it inherits, Windows PowerShell
 * cannot load the module that has it.
 */
function accountsOf(file: string): string[] {
  const script = `[System.IO.File]::GetAccessControl($env:ACL_FILE).GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }`
  // PowerShell itself sometimes fails to start or answers nothing on a busy machine: ask again before giving up.
  for (let tries = 1; ; tries++) {
    try {
      const accounts = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', env: { ...process.env, ACL_FILE: file } })
        .split(/\r?\n/)
        .filter(Boolean)
      if (accounts.length > 0 || tries >= 3) return accounts
    } catch (err) {
      if (tries >= 3) throw err
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
  }
}

async function gone(path: string): Promise<boolean> {
  const until = Date.now() + 30_000
  while (existsSync(path) && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
  return !existsSync(path)
}

test('input given whole reaches the command as written, through no input pipe', { timeout: 60_000 }, async () => {
  const { folder, line } = standInFolder()
  try {
    const run = runHidden(line(), { stdin: question })
    let out = ''
    run.onData((d) => (out += d.toString('utf8')))
    assert.equal(await new Promise((done) => run.onExit(done)), 0)
    const said = JSON.parse(out) as { read: string; pipes: string[]; file: string | null }
    assert.equal(said.read, question)
    if (!windows) return
    assert.deepEqual(said.pipes.filter((n) => !n.endsWith('-out')), [])
    assert.ok(said.file && !existsSync(dirname(said.file)), 'the file is removed once the run ends')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('input given as it goes reaches the command, also with its pipe opened twice', { skip: !windows, timeout: 60_000 }, async (t) => {
  const { folder, line } = standInFolder()
  const PIPES = '\\\\.\\pipe\\'
  const before = new Set(readdirSync(PIPES))
  let taken = -1
  t.after(() => closeSync(taken))
  try {
    const run = runHidden(line(), { input: true })
    let out = ''
    run.onData((d) => (out += d.toString('utf8')))
    run.write('first ')
    while (taken < 0) {
      const name = readdirSync(PIPES).find((n) => !before.has(n) && n.startsWith(`oyakata-run-${process.pid}-`) && n.endsWith('-in'))
      if (name) taken = openSync(PIPES + name, 'r')
    }
    const exit = new Promise((done) => run.onExit(done))
    // Both are there by now, whichever came first.
    setTimeout(() => {
      run.write('second')
      run.end()
    }, 3000)
    const late = setTimeout(() => run.kill(), 20_000)
    await exit
    clearTimeout(late)
    assert.equal((JSON.parse(out) as { read: string }).read, 'first second')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

// Elsewhere than on Windows the input goes through a pipe, which breaks when it is not read: the
// error is taken where the command is started (see shared/hiddenChild.ts).
test('a command that ends without reading its input does no harm', { timeout: 60_000 }, async () => {
  const run = runHidden(`"${process.execPath}" -e "0"`, { stdin: 'x'.repeat(8_000_000) })
  assert.equal(await new Promise((done) => run.onExit(done)), 0)
})

test('the file of a stopped command is for this user only, and is removed', { skip: !windows, timeout: 60_000 }, async (t) => {
  const { folder, line } = standInFolder()
  try {
    const run = runHidden(line('stay'), { stdin: question })
    // However the test ends: a command left running would keep the whole test run from ending.
    t.after(() => run.kill())
    const said = await new Promise<{ file: string }>((done) => run.onData((d) => done(JSON.parse(d.toString('utf8')))))
    // Everyone, anonymous, any signed-in account, any local user.
    const others = ['S-1-1-0', 'S-1-5-7', 'S-1-5-11', 'S-1-5-32-545']
    const accounts = accountsOf(said.file)
    assert.ok(accounts.length > 0)
    assert.deepEqual(accounts.filter((a) => others.includes(a)), [])
    run.kill()
    assert.ok(await gone(dirname(said.file)))
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})
