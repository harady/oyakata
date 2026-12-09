import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, makeRedactor, makeZip } from './diagnostics.ts'

const names = {
  sessions: ['Fix the login bug', 'Fix the login'],
  workbenches: ['Secret Project'],
  folders: ['C:\\Users\\alice\\code\\acme-app', 'C:\\Users\\alice\\code\\acme-app\\.claude\\worktrees\\sub1'],
  user: 'alice',
  places: ['C:\\Users\\alice', 'C:\\Users\\alice\\AppData\\Roaming\\Oyakata'],
}

test('paths, names, the user and mail addresses are hidden; the same name has the same stand-in', () => {
  const hide = makeRedactor(names)
  const out = hide('opened C:/Users/alice/code/acme-app in "Fix the login bug" of Secret Project by alice@example.com\nagain Fix the login bug')
  assert.doesNotMatch(out, /alice|acme|login|Secret|example/)
  assert.match(out, /<folder-1> in "<session-1>" of <workbench-1> by <mail>\nagain <session-1>/)
})

test('the longest path goes first, and a path in either slash style is found', () => {
  const hide = makeRedactor(names)
  assert.equal(hide('C:\\Users\\alice\\code\\acme-app\\.claude\\worktrees\\sub1\\x'), '<folder-2>\\…')
  assert.equal(hide('C:\\Users\\alice\\AppData\\Roaming\\Oyakata\\logs'), '<place>\\logs')
  assert.equal(hide('c:/users/alice/notes'), '<place>/…')
})

test('what looks like a key is hidden, short names are left alone', () => {
  const hide = makeRedactor({ ...names, sessions: ['ab'] })
  assert.doesNotMatch(hide('token=abcdefghijklmnop1234'), /abcdefgh/)
  assert.equal(hide('ab is fine'), 'ab is fine')
})

test('a zip holds the files, readable back with the right sums', () => {
  const zip = makeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.txt', data: 'ワールド' }])
  const view = new DataView(zip.buffer, zip.byteOffset)
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50)
  assert.equal(view.getUint16(zip.length - 22 + 10, true), 2)
  assert.equal(view.getUint32(14, true), crc32(new TextEncoder().encode('hello')))
  assert.equal(new TextDecoder().decode(zip.subarray(30 + 5, 30 + 5 + 5)), 'hello')
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
})

test('a name is found whole, not inside a longer word; the app and the agents are not hidden', () => {
  const hide = makeRedactor({ ...names, workbenches: ['Oyakata', 'Main', 'chat', 'Claude', 'work'], sessions: ['Fix'], user: 'ali' })
  assert.equal(hide('Oyakata 0.0.46 started (Main, chat, Claude Code)'), 'Oyakata 0.0.46 started (Main, chat, Claude Code)')
  assert.equal(hide('network Fixture Fix it, alice'), 'network Fixture <session-1> it, alice')
  assert.equal(hide('a work-tree'), 'a <workbench-1>-tree')
})

test('a path the state no longer knows keeps nothing the person named; the app’s own files stay', () => {
  const hide = makeRedactor(names)
  assert.equal(hide('could not verify worktree ~\\work\\Client Name\\old-repo for this repository'), 'could not verify worktree ~\\… for this repository')
  assert.equal(hide('D:\\clients\\bigco\\site is gone'), 'D:\\… is gone')
  assert.equal(hide('at /home/bob/secret/a.ts:3:1'), 'at /home/…:3:1')
  assert.equal(hide('\\\\server\\share\\plans'), '\\\\…')
  assert.equal(
    hide('at C:\\Users\\alice\\AppData\\Local\\Programs\\oyakata\\resources\\app.asar\\out\\main\\index.js:12:5'),
    'at <place>\\AppData\\Local\\Programs\\oyakata\\resources\\app.asar\\out\\main\\index.js:12:5',
  )
  // A folder name the state knows, in the middle of a path: what follows is hidden too.
  assert.equal(hide('~\\code\\acme-app\\.claude\\worktrees\\bigco is gone'), '~\\…\\.claude\\worktrees\\… is gone')
  assert.equal(hide('see https://example.com/docs/home/page'), 'see https://example.com/docs/home/page')
})

test('a repository on GitHub and a title an older version logged are hidden', () => {
  const hide = makeRedactor(names)
  assert.equal(hide('push to git@github.com:acme/plans.git failed'), 'push to <mail>:<repo> failed')
  assert.equal(hide('GET https://github.com/acme/plans/pull/3'), 'GET https://github.com/<repo>/pull/3')
  assert.equal(hide('Messages held for "Merge with \\"BigCo\\"" 5 minutes'), 'Messages held for "<session>" 5 minutes')
  assert.equal(hide('Messages held for "Fix the login bug" 5 minutes'), 'Messages held for "<session-1>" 5 minutes')
})

test('a repository is hidden in an API address and in what gh says of it', () => {
  const hide = makeRedactor(names)
  assert.equal(hide('GET https://api.github.com/repos/acme/plans/pulls'), 'GET https://api.github.com/repos/<repo>/pulls')
  assert.equal(hide('https://raw.githubusercontent.com/acme/plans/main/a'), 'https://raw.githubusercontent.com/<repo>/main/a')
  assert.equal(hide("Could not resolve to a Repository with the name 'acme/plans'."), "Could not resolve to a Repository with the name '<repo>'.")
})

test('a quoted path is hidden with its spaces; places outside the home are hidden too', () => {
  const hide = makeRedactor(names)
  assert.equal(hide("ENOENT: open 'D:\\clients\\Big Co Project' failed"), "ENOENT: open 'D:\\…' failed")
  assert.equal(hide('in /opt/bigco/app and /workspace/bigco'), 'in /opt/… and /workspace/…')
})

test('which program was not found, and the public parts of a stack line, stay', () => {
  const hide = makeRedactor(names)
  const stay = (from: string, to = from) => assert.equal(hide(from), to)
  stay('spawn C:\\Users\\alice\\AppData\\Roaming\\npm\\claude.cmd ENOENT', 'spawn <place>\\AppData\\Roaming\\npm\\claude.cmd ENOENT')
  stay('spawn C:\\Program Files\\nodejs\\node.exe ENOENT')
  stay('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  stay('C:\\Users\\bob\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js:10:2', 'C:\\Users\\…\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js:10:2')
  stay('C:\\Program Files\\oyakata\\resources\\electron.asar\\browser\\init.js:3:4')
  stay('D:\\work\\site\\node_modules\\@bigco\\secret\\a.js', 'D:\\…\\node_modules\\…')
})

test('a project’s own lib does not show its packages; a global install’s lib does', () => {
  const hide = makeRedactor(names)
  assert.equal(hide('at C:\\work\\bigco\\lib\\node_modules\\@bigco\\secret-sdk\\index.js:1:1'), 'at C:\\…\\lib\\node_modules\\…:1:1')
  assert.equal(hide('~/code/lib/node_modules/@bigco/sdk'), '~/…/lib/node_modules/…')
  // A longer one is first taken for a token, and nothing after the mask stays.
  assert.equal(hide('~/code/packages/lib/node_modules/@bigco/sdk'), '~[hidden]…')
  assert.equal(hide('open /srv/clients/acme/website/source/お客様/a.txt failed'), 'open [hidden]… failed')
  assert.equal(hide('/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js'), '/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js')
  assert.equal(hide('~/.nvm/versions/node/v22.12.0/lib/node_modules/@anthropic-ai/claude-code/cli.js'), '~/.nvm/versions/node/v22.12.0/lib/node_modules/@anthropic-ai/claude-code/cli.js')
})
