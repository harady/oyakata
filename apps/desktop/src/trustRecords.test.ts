// The folders Codex's record of its trust in a folder is looked for under. With real git and real
// links, in a temporary folder. The person trusts the parent or a folder of worktrees in the app;
// the record of Codex is on the repository, or on the real folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { codexNamesPermission } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const asked: { place: string; call: string }[] = []
const there: { answer: object } = { answer: {} }
Object.assign(globalThis, { askedThere: asked, answerThere: there })
loadAsBuilt({
  './farFolder': `export const askMachine = async (place, call, args) => { globalThis.askedThere.push({ place, call, args: args('/src/app-one') }); return globalThis.answerThere.answer }`,
})
const { trustRecordPlaces } = await import('./main/trustRecords.ts')
const { worktreeCalls } = await import('./main/farCalls/worktrees.ts')
const { farTrustRecordPlaces } = await import('./main/farWorktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-records-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, windowsHide: true, stdio: 'ignore' })
const src = join(base, 'src')
const app = join(src, 'app')
const beside = join(src, 'app-one')
const apart = join(base, 'worktrees', 'app-two')
const plain = join(base, 'plain')
const link = join(base, 'links', 'app')
for (const folder of [app, plain, join(base, 'worktrees'), join(base, 'links')]) mkdirSync(folder, { recursive: true })
git(app, 'init', '-q', '-b', 'main')
git(app, 'commit', '-q', '--allow-empty', '-m', 'first')
git(app, 'worktree', 'add', '-q', '-b', 'one', beside)
git(app, 'worktree', 'add', '-q', '-b', 'two', apart)
symlinkSync(app, link, 'junction')

/** Whether a chat in `folder` is left as Codex's settings have it, with its record of no trust on `recorded`. */
const leftAsIs = async (folder: string, recorded: string, places = trustRecordPlaces): Promise<boolean> => {
  const found = await places(folder)
  assert.ok(found)
  return codexNamesPermission({ layers: [{ name: { type: 'user' }, config: { projects: { [recorded]: { trust_level: 'untrusted' } } } }] }, found)
}

test('a worktree beside its repository: the record on the repository counts', async () => {
  assert.equal(await leftAsIs(beside, app), true)
  assert.equal(await leftAsIs(beside, join(src, 'other')), false)
})

test('a worktree in a folder of worktrees: the record on the repository counts', async () => {
  assert.equal(await leftAsIs(apart, app), true)
  assert.equal(await leftAsIs(apart, beside), false)
})

test('a link: the record on the real folder counts, and one on the link', async () => {
  assert.equal(await leftAsIs(link, app), true)
  assert.equal(await leftAsIs(link, link), true)
  assert.equal(await leftAsIs(link, plain), false)
})

test('a folder in no repository has only itself', async () => {
  assert.deepEqual(await trustRecordPlaces(plain), [plain])
})

test('where the repository or the folder cannot be told, nothing is', async () => {
  const broken = join(base, 'broken')
  mkdirSync(broken)
  writeFileSync(join(broken, '.git'), `gitdir: ${join(base, 'gone')}\n`)
  assert.equal(await trustRecordPlaces(broken), null)
  assert.equal(await trustRecordPlaces(join(base, 'not-there')), null)
})

test('another machine answers with the same look at its own folders', async () => {
  const places = async (folder: string) => worktreeCalls['worktrees:trust-records'](folder)
  assert.equal(await leftAsIs(beside, app, places), true)
  assert.equal(await leftAsIs(apart, app, places), true)
  assert.equal(await leftAsIs(link, app, places), true)
  assert.equal(await worktreeCalls['worktrees:trust-records']('app'), null)
})

test('its folders are given as it writes them, and none when it does not say', async () => {
  there.answer = { ok: true, value: ['/src/app-one', '/src/app'] }
  assert.deepEqual(await farTrustRecordPlaces('ssh://box/src/app-one'), ['/src/app-one', '/src/app'])
  assert.deepEqual(asked.at(-1), { place: 'ssh://box/src/app-one', call: 'worktrees:trust-records', args: ['/src/app-one'] })
  for (const answer of [{ ok: true, value: null }, { ok: false, why: 'apart' }, { ok: false, why: 'failed', message: 'no such call' }]) {
    there.answer = answer
    assert.equal(await farTrustRecordPlaces('ssh://box/src/app-one'), null)
  }
})
