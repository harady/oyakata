import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess, { spawnSync } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import { applyShellEnv, mergePath, parseShellEnv, readShellEnv, renewLoginShellPath, takeLoginShellEnv, withInstallersFolders } from './main/loginShellEnv.ts'

const MARK = '_OYAKATA_SHELL_ENV_'

test('the environment is read from between the marks, whatever the startup files printed around it', () => {
  const env = { PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/Users/a', SHLVL: '2', _: '/usr/bin/env', ELECTRON_RUN_AS_NODE: '1' }
  const out = parseShellEnv(`Welcome!\n${MARK}${JSON.stringify(env)}${MARK}\nbye`)
  assert.deepEqual(out, { PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/Users/a' })
  // Nothing usable: none at all, no marks, broken, or with no PATH.
  assert.equal(parseShellEnv(''), null)
  assert.equal(parseShellEnv(JSON.stringify(env)), null)
  assert.equal(parseShellEnv(`${MARK}{not json${MARK}`), null)
  assert.equal(parseShellEnv(`${MARK}${JSON.stringify({ HOME: '/h' })}${MARK}`), null)
  assert.equal(parseShellEnv(`${MARK}[1]${MARK}`), null)
})

test('a PATH character split between shell writes reaches the app intact', async (t) => {
  const stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdout })
  const spawn = t.mock.method(childProcess, 'spawn', () => child)
  syncBuiltinESMExports()
  try {
    const result = readShellEnv('/bin/zsh', '/app')
    const PATH = '/home/\u00e9quipe/bin:/usr/bin'
    const bytes = Buffer.from(MARK + JSON.stringify({ PATH }) + MARK)
    const cut = bytes.indexOf(0xc3) + 1
    const ended = once(stdout, 'end')
    stdout.write(bytes.subarray(0, cut))
    stdout.end(bytes.subarray(cut))
    await ended
    child.emit('close', 0)
    assert.equal((await result)?.PATH, PATH)
  } finally {
    spawn.mock.restore()
    syncBuiltinESMExports()
  }
})

// A real shell, where there is one: what it exports reaches the app.
const bash = spawnSync('bash', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok'
test('a shell is asked for its environment', { skip: !bash && 'no bash here' }, async () => {
  const before = process.env.OYAKATA_FROM_SHELL
  process.env.OYAKATA_FROM_SHELL = 'yes'
  try {
    // Given a minute: a login shell on a busy computer (many checks at once) can take more than
    // the app's own wait, and what is checked here is what it answers, not how fast.
    const env = await readShellEnv('bash', process.execPath, 60_000)
    assert.ok(env, 'the shell answered')
    assert.equal(env.OYAKATA_FROM_SHELL, 'yes')
    assert.ok(env.PATH)
    assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  } finally {
    if (before === undefined) delete process.env.OYAKATA_FROM_SHELL
    else process.env.OYAKATA_FROM_SHELL = before
  }
})

test('a shell that cannot start gives nothing', async () => {
  assert.equal(await readShellEnv('/no/such/shell', process.execPath), null)
})

test('the shell’s folders come first, then the others, each once', () => {
  assert.equal(mergePath('/opt/homebrew/bin:/usr/bin:/bin', '/usr/bin:/bin:/usr/sbin:/sbin'), '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin')
  assert.equal(mergePath('/a::/b', undefined), '/a:/b')
})

test('the folders the agents’ installers use are looked in last, and stay when the shell’s PATH comes', { skip: process.platform === 'win32' && 'not on Windows' }, () => {
  const [local, others] = ['/Users/a/.local/bin', '/Users/a/.kilo/bin:/Users/a/.mimocode/bin']
  assert.equal(withInstallersFolders('/usr/bin:/bin', '/Users/a'), `/usr/bin:/bin:${local}:${others}`)
  assert.equal(withInstallersFolders(`${local}:/usr/bin`, '/Users/a'), `${local}:/usr/bin:${others}`)
  const target: Record<string, string | undefined> = { PATH: withInstallersFolders('/usr/bin', '/Users/a') }
  applyShellEnv({ PATH: '/opt/homebrew/bin:/usr/bin' }, target)
  assert.equal(target.PATH, `/opt/homebrew/bin:/usr/bin:${local}:${others}`)
})

test('on Windows too the folders the agents’ installers use are looked in last', { skip: process.platform !== 'win32' && 'only on Windows' }, () => {
  const others = 'C:\\Users\\a\\.kilo\\bin;C:\\Users\\a\\.mimocode\\bin'
  assert.equal(withInstallersFolders('C:\\Windows;', 'C:\\Users\\a'), `C:\\Windows;C:\\Users\\a\\.local\\bin;${others}`)
  // There already, written another way: it stays where it is.
  assert.equal(withInstallersFolders('c:\\users\\A\\.local\\bin\\;C:\\Windows', 'C:\\Users\\a'), `c:\\users\\A\\.local\\bin\\;C:\\Windows;${others}`)
})

test('a shell that did not answer as the app started is asked again when the person checks again', async (t) => {
  const { platform, env } = process
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: platform })
    process.env = env
  })
  Object.defineProperty(process, 'platform', { value: 'linux' })
  process.env = { PATH: '/usr/bin', HOME: '/home/a', SHELL: '/bin/zsh' }
  const asked: string[] = []
  let answer: Record<string, string> | null = null
  const read = async (shell: string) => (asked.push(shell), answer)
  assert.equal(await takeLoginShellEnv(read), false)
  await renewLoginShellPath(read)
  assert.ok(!process.env.PATH!.includes('/opt/tools/bin'))
  answer = { PATH: '/opt/tools/bin:/usr/bin' }
  await renewLoginShellPath(read)
  assert.deepEqual(asked, ['/bin/zsh', '/bin/zsh', '/bin/zsh'])
  assert.ok(process.env.PATH!.startsWith('/opt/tools/bin:/usr/bin'))
  // The PATH is known from then on.
  assert.equal(await takeLoginShellEnv(read), true)
  assert.equal(asked.length, 3)
})

test('a PATH read again brings the version managers\' values with it, as the first reading does', () => {
  const target: Record<string, string | undefined> = { PATH: '/usr/bin', __MISE_DIFF: 'old', FNM_MULTISHELL_PATH: '/old' }
  applyShellEnv({ PATH: '/opt/new/bin:/usr/bin', __MISE_DIFF: 'new', FNM_MULTISHELL_PATH: '/new' }, target)
  assert.equal(target.PATH, '/opt/new/bin:/usr/bin')
  assert.equal(target.__MISE_DIFF, 'new')
  assert.equal(target.FNM_MULTISHELL_PATH, '/new')
  // No PATH in the reading: nothing is touched.
  applyShellEnv({ __MISE_DIFF: 'x' }, target)
  assert.equal(target.__MISE_DIFF, 'new')
})
