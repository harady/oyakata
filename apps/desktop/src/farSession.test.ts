// What a session on another machine needs there (src/main/farSession.ts), with this computer in
// place of the machine. e2e/far-host.e2e.mjs does it whole, on Linux.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { loadAsBuilt } from './mainImports.ts'
import { COPIES_FILE, FAR_ANSWER, FAR_FOLDERS_MAX, type FarEnvironments } from './shared/farJobs.ts'

loadAsBuilt()
const { farAgents, farEnv, farFolders, farProgram, farProgramProblem, keepFarFilesOf, putFarFile, putFarFiles, sessionEnvOf, tidyFar } = await import('./main/farSession.ts')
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
    const { env } = await farEnv(here({ PATH: process.env.PATH, HOME: home, NOTE: 'plain' }), { helper, data: join(home, 'data') }, null, 1000)
    assert.equal(env.NOTE, 'plain')
    assert.equal(env.HOME, home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('asked again, a shell that does not say in time leaves what it said before, on the same machine only', async () => {
  const says = (said: FarEnvironments): StartFar => () => ({
    input: new PassThrough().resume(),
    output: Readable.from([`${FAR_ANSWER}${JSON.stringify(said)}\n`]),
    errors: Readable.from([]),
    ended: new Promise((done) => setTimeout(() => done({ code: 0 }), 20)),
    stop: () => {},
  })
  const far = { helper: ['.oyakata/host/node', 'far.js'], data: 'data' }
  const plain = { PATH: '/usr/bin' }
  const before = { env: { PATH: '/usr/bin', NOTE: 'before' }, word: 'one' }
  assert.equal((await farEnv(says({ plain, shell: { ...plain, NOTE: 'now' }, word: 'one' }), far, before)).env.NOTE, 'now')
  assert.equal((await farEnv(says({ plain, shell: null, word: 'one' }), far, before)).env.NOTE, 'before')
  for (const word of ['two', null]) assert.equal((await farEnv(says({ plain, shell: null, word }), far, before)).env.NOTE, undefined)
  // Windows has no such shell: what it says is all there is.
  const windows = { helper: ['.oyakata\\host\\node.exe', 'far.js'], data: 'data' }
  assert.equal((await farEnv(says({ plain: { ...plain, NOTE: 'now' }, shell: null, word: 'one' }), windows, before)).env.NOTE, 'now')
})

test('a machine says a word of its own, the same each time, and one set up anew another', { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-far-word-'))
  const data = join(home, '.oyakata', 'data', 'one')
  const word = async (folder = data): Promise<string | null> => (await farEnv(here(), { helper, data: folder }, null, 1000)).word
  try {
    const first = await word()
    assert.match(first ?? '', /^[0-9a-f-]{36}$/)
    assert.equal(await word(), first)
    rmSync(join(home, '.oyakata'), { recursive: true })
    const second = await word()
    assert.match(second ?? '', /^[0-9a-f-]{36}$/)
    assert.notEqual(second, first)
    // Where nothing can be kept, it has none.
    writeFileSync(join(home, 'a-file'), '')
    assert.equal(await word(join(home, 'a-file')), null)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('an agent there is asked by its own command whether it is signed in', { skip: process.platform === 'win32' && 'for programs of a Unix', timeout: 120_000 }, async () => {
  const bin = mkdtempSync(join(tmpdir(), 'oyakata-far-agents-'))
  const program = (name: string, script: string): void => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  try {
    program('claude', '[ "$1 $2" = "auth status" ] && echo "{\\"loggedIn\\": $SIGNED}"; sleep 30 &')
    program('codex', 'sleep 30')
    const env = { PATH: `${bin}:/usr/bin:/bin`, SIGNED: 'true' }
    assert.deepEqual(await farAgents(here(), { helper }, env, ['claude', 'codex', 'grok'], 1500), { claude: 'ready', codex: 'unknown', grok: 'not-installed' })
    assert.deepEqual(await farAgents(here(), { helper }, { ...env, SIGNED: 'false' }, ['claude']), { claude: 'needs-sign-in' })
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
})

test('an agent on Windows is asked through the script npm starts it with', { skip: process.platform !== 'win32' && 'for Windows', timeout: 120_000 }, async () => {
  const bin = mkdtempSync(join(tmpdir(), 'oyakata-far-agents-'))
  try {
    writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
    writeFileSync(join(bin, 'cli.js'), 'console.log(JSON.stringify({ loggedIn: process.argv.slice(2).join(" ") === "auth status" }))')
    const env = { ...process.env, Path: undefined, PATH: `${bin};${dirname(process.execPath)}` } as unknown as Record<string, string>
    assert.deepEqual(await farAgents(here(), { helper }, env, ['claude', 'grok']), { claude: 'ready', grok: 'not-installed' })
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
})

test('on Windows an agent is started there by what the script npm wrote starts, or is told why not', { skip: process.platform !== 'win32' && 'for Windows', timeout: 120_000 }, async () => {
  const bin = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-far-program-')))
  try {
    writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
    writeFileSync(join(bin, 'node.exe'), '')
    const env = { ...process.env, Path: undefined, PATH: bin } as unknown as Record<string, string>
    assert.deepEqual(await farProgram(here(), { helper }, ['claude', '-p', 'two words'], env), { file: join(bin, 'node.exe'), args: [join(bin, 'cli.js'), '-p', 'two words'] })
    assert.deepEqual(await farProgram(here(), { helper }, ['grok'], env), { error: 'grok was not found' })
    assert.equal(farProgramProblem(['grok'], 'grok was not found'), 'grok was not found')
    // One there that only a shell starts: a terminal there does.
    writeFileSync(join(bin, 'hand.cmd'), '@echo off\r\nif "%1"=="" goto :eof\r\ncall "%~dp0\\setup.bat" && start /b tool %*\r\n')
    const hand = await farProgram(here(), { helper }, ['hand'], env)
    assert.ok('error' in hand && /cannot be started without a shell/.test(hand.error), JSON.stringify(hand))
    assert.match(farProgramProblem(['hand'], 'error' in hand ? hand.error : ''), /Start it in a terminal there instead/)
    // One that names a script and runs something first: not read there.
    writeFileSync(join(bin, 'first.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%~dp0\\setup.js"\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
    const first = await farProgram(here(), { helper }, ['first'], env)
    assert.ok('error' in first && /cannot be started without a shell/.test(first.error), JSON.stringify(first))
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
})

test('at the top of a Windows machine are its drives', { skip: process.platform !== 'win32' && 'for Windows' }, async () => {
  const top = await farFolders(here(), { helper }, '/')
  assert.ok('path' in top && top.drives && top.path === '/')
  const drive = process.env.SystemDrive ?? 'C:'
  assert.ok(top.folders.some((f) => f.name === drive))
  const inside = await farFolders(here(), { helper }, `${drive}/`)
  assert.ok('path' in inside && !inside.drives && inside.path === `${drive}/`, JSON.stringify(inside).slice(0, 300))
  assert.ok(inside.folders.some((f) => f.name === 'Windows') && !inside.folders.some((f) => f.name.startsWith('$')))
  // Hidden by Windows, or an old name nobody may list.
  assert.ok(!inside.folders.some((f) => /^(ProgramData|Documents and Settings)$/.test(f.name)))
})

test('a folder there is told with those in it, or why it is not', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-far-folders-')))
  // With `/` between folders on Windows too, as a place is written.
  const told = (path: string): string => path.replaceAll('\\', '/')
  const start = here({ ...process.env, HOME: home, USERPROFILE: home })
  try {
    for (const name of ['b', 'A', 'app 10', 'app 2/.git', '.hidden']) mkdirSync(join(home, name), { recursive: true })
    writeFileSync(join(home, 'file'), '')
    const top = await farFolders(start, { helper })
    assert.deepEqual(top, { path: told(home), git: false, folders: [{ name: 'A', git: false }, { name: 'app 2', git: true }, { name: 'app 10', git: false }, { name: 'b', git: false }] })
    assert.deepEqual(await farFolders(start, { helper }, '~/app 2'), { path: told(join(home, 'app 2')), git: true, folders: [] })
    assert.deepEqual(await farFolders(start, { helper }, join(home, 'none')), { problem: 'missing' })
    for (let i = 0; i < FAR_FOLDERS_MAX + 3; i++) mkdirSync(join(home, 'b', String(i)))
    const many = await farFolders(start, { helper }, join(home, 'b'))
    assert.ok('path' in many && many.folders.length === FAR_FOLDERS_MAX && many.more === 3)
    assert.deepEqual(await farFolders(start, { helper }, join(home, 'file')), { problem: 'missing' })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('copies nothing has used for a month are removed there, and no other', { skip: process.platform === 'darwin' && 'for a system sessions run on', timeout: 120_000 }, async () => {
  const host = join(mkdtempSync(join(tmpdir(), 'oyakata-far-tidy-')), 'host')
  const days = (n: number): Date => new Date(Date.now() - n * 24 * 60 * 60 * 1000)
  const made = { 'node-v24.0.0-linux-x64': 90, 'node-v22.0.0-linux-x64': 90, 'code-aaaa': 90, 'code-bbbb': 90, 'code-cccc': 90, 'code-dddd': 20, 'code-eeee.part-1234': 2, 'code-ffff.part-1234': 0, 'my-own': 90 }
  for (const [name, age] of Object.entries(made)) {
    mkdirSync(join(host, name), { recursive: true })
    writeFileSync(join(host, name, 'x.js'), 'setInterval(() => {}, 1000)')
    utimesSync(join(host, name), days(age), days(age))
  }
  // Another computer's Oyakata still runs its own.
  const runs = spawn(process.execPath, [join(host, 'code-cccc', 'x.js')], { stdio: 'ignore' })
  if (process.platform === 'win32') {
    // As the program that starts a host there notes it; and one that ended since.
    for (const [id, pid, copy] of [['one', runs.pid, 'code-cccc'], ['two', 2 ** 30, 'code-bbbb']] as const) {
      mkdirSync(join(host, '..', 'data', id), { recursive: true })
      writeFileSync(join(host, '..', 'data', id, COPIES_FILE), JSON.stringify({ pid, copies: [copy] }))
    }
  }
  const start: StartFar = ([, , ...args]) => here()([...helper, ...args])
  try {
    const removed = await tidyFar(start, { helper: [`${host}/node-v24.0.0-linux-x64/node`, `${host}/code-aaaa/far.js`] })
    assert.deepEqual(removed.sort(), ['code-bbbb', 'code-eeee.part-1234', 'node-v22.0.0-linux-x64'])
    assert.deepEqual(readdirSync(host).sort(), ['code-aaaa', 'code-cccc', 'code-dddd', 'code-ffff.part-1234', 'my-own', 'node-v24.0.0-linux-x64'])
    assert.ok(statSync(join(host, 'code-aaaa')).mtimeMs > days(1).getTime())
  } finally {
    runs.kill()
    rmSync(join(host, '..'), { recursive: true, force: true })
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

test('a file given to an agent there is sent whole, under a name of its own', { timeout: 120_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-far-file-'))
  try {
    const far = { helper, data }
    const bytes = Buffer.from([...Array(70_000).keys()].map((n) => n % 256))
    const path = join(data, 'given.bin')
    writeFileSync(path, bytes)
    const first = await putFarFile(here(), far, 'one', { path, name: '報告-1.bin', bytes: bytes.length })
    assert.match(first.replaceAll('\\', '/'), /\/sessions\/one\/attached-[0-9a-f]{8}\/報告-1\.bin$/)
    assert.deepEqual(readFileSync(first), bytes)
    // Sent again, the one before stays as it is.
    assert.notEqual(await putFarFile(here(), far, 'one', { path, name: '報告-1.bin', bytes: bytes.length }), first)
    // Cut off on the way: nothing is left that looks whole.
    await assert.rejects(putFarFile(here(), far, 'two', { path, name: 'cut.bin', bytes: bytes.length + 1 }), /did not come whole/)
    for (const folder of readdirSync(join(data, 'sessions', 'two'))) assert.deepEqual(readdirSync(join(data, 'sessions', 'two', folder)), [])
    await assert.rejects(putFarFile(here(), far, '../out', { path, name: 'a', bytes: 1 }), /Not a file's name/)
    // An answer that names another place is not taken.
    const answers = (answer: unknown): StartFar => () => here()([process.execPath, '-e', `process.stdin.resume().on('end', () => console.log(${JSON.stringify(FAR_ANSWER + JSON.stringify(answer))}))`])
    for (const answer of [path, `${data}/sessions/one/given.bin`, { path }, null]) {
      await assert.rejects(putFarFile(answers(answer), far, 'one', { path, name: 'given.bin', bytes: bytes.length }), /not put where/)
    }
    // Given only to the machine it is meant for, once that has said so.
    await farEnv(here(), far)
    const word = readFileSync(join(data, 'machine-word'), 'utf8').trim()
    const known = await putFarFile(here(), far, 'three', { path, name: 'given.bin', bytes: bytes.length }, word)
    assert.deepEqual(readFileSync(known), bytes)
    let given = 0
    const counted: StartFar = (command) => {
      const program = here()(command)
      const write = program.input.write.bind(program.input) as (chunk: Buffer, ...rest: unknown[]) => boolean
      program.input.write = ((chunk: Buffer, ...rest: unknown[]) => { given += chunk.length; return write(chunk, ...rest) }) as typeof program.input.write
      return program
    }
    await putFarFile(counted, far, 'three', { path, name: 'given.bin', bytes: bytes.length }, word)
    assert.equal(given, bytes.length)
    given = 0
    await assert.rejects(putFarFile(counted, far, 'four', { path, name: 'given.bin', bytes: bytes.length }, 'of another'), /Another machine answers/)
    assert.equal(given, 0)
    const empty = join(data, 'empty.txt')
    writeFileSync(empty, '')
    await assert.rejects(putFarFile(here(), far, 'five', { path: empty, name: 'empty.txt', bytes: 0 }, 'of another'), /Another machine answers/)
    assert.equal(readFileSync(await putFarFile(here(), far, 'five', { path: empty, name: 'empty.txt', bytes: 0 }, word), 'utf8'), '')
    for (const folder of readdirSync(join(data, 'sessions', 'four'))) assert.deepEqual(readdirSync(join(data, 'sessions', 'four', folder)), [])
    await keepFarFilesOf(here(), far, ['two'])
    assert.equal(existsSync(first), false)
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})
