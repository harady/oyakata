// What a permission card may say instead of a file's whole path.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { approvalPlace } from './main/approvalPlace.ts'
import { answerApproval, holdApproval, onApprovals, pendingApprovals, releaseSession } from './main/approvals.ts'

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-approval-place-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
const folder = join(base, 'shop')
mkdirSync(join(folder, 'src'), { recursive: true })
mkdirSync(join(base, 'other'))
writeFileSync(join(folder, 'src', 'orders.js'), '')
writeFileSync(join(base, 'other', 'keys.txt'), '')
// A link to a folder needs no rights on Windows when it is a junction.
symlinkSync(join(base, 'other'), join(folder, 'out'), 'junction')
symlinkSync(join(folder, 'src'), join(folder, 'in'), 'junction')
symlinkSync(folder, join(base, 'opened'), 'junction')
symlinkSync(join(base, 'gone'), join(folder, 'nowhere'), 'junction')

test('a file in the folder is named by its path there, one not made yet too', async () => {
  assert.equal(await approvalPlace(folder, join(folder, 'src', 'orders.js')), join('src', 'orders.js'))
  assert.equal(await approvalPlace(folder, join(folder, 'new', 'deep', 'guide.md')), join('new', 'deep', 'guide.md'))
  assert.equal(await approvalPlace(folder, join(folder, '.git', 'config')), join('.git', 'config'))
})

test('a folder opened through a link has its files by either name', async () => {
  const opened = join(base, 'opened')
  assert.equal(await approvalPlace(opened, join(opened, 'src', 'orders.js')), join('src', 'orders.js'))
  assert.equal(await approvalPlace(opened, join(folder, 'src', 'orders.js')), join('src', 'orders.js'))
})

test('the whole path stays for what is outside, or is not surely inside', async () => {
  const slash = process.platform === 'win32' ? '\\' : '/'
  for (const file of [
    join(base, 'other', 'keys.txt'),
    join(base, 'shop-two', 'a.js'),
    folder,
    [folder, 'src', '..', 'src', 'orders.js'].join(slash),
    [folder, '..', 'other', 'keys.txt'].join(slash),
    // Through a link: out of the folder, to another place in it, to nothing.
    join(folder, 'out', 'keys.txt'),
    join(folder, 'out', 'new.txt'),
    join(folder, 'out'),
    join(folder, 'in', 'orders.js'),
    join(folder, 'nowhere', 'a.txt'),
    join(folder, 'nowhere'),
    // A file taken for a folder, a sign that turns the text around, and a relative path.
    join(folder, 'src', 'orders.js', 'a.txt'),
    join(folder, 'a\u202etxt.js'),
    join('src', 'orders.js'),
  ]) assert.equal(await approvalPlace(folder, file), null, file)
  assert.equal(await approvalPlace(join(base, 'not-there'), join(base, 'not-there', 'a.js')), null)
})

test('names Windows reads otherwise keep the whole path', { skip: process.platform !== 'win32' }, async () => {
  for (const name of ['new.txt.', 'new.txt ', 'src.\\new.txt', 'new.txt:stream']) assert.equal(await approvalPlace(folder, `${folder}\\${name}`), null, name)
  assert.equal(await approvalPlace(folder, folder.replaceAll('\\', '/') + '/src/orders.js'), 'src\\orders.js')
})

test('a request that hangs on the folder is settled as it comes', () => {
  const told: (true | undefined)[] = []
  const ask = (cwd: string) => holdApproval('s', { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd }, () => {}, () => {})
  const handlers = { request: (r: { plainYes?: true; plainWhere?: unknown }) => { assert.equal(r.plainWhere, undefined); told.push(r.plainYes) }, cleared: () => {} }
  onApprovals({ ...handlers, folder: () => folder })
  ask(folder)
  ask(join(folder, 'src'))
  releaseSession('s')
  onApprovals(handlers)
  ask(folder)
  releaseSession('s')
  assert.deepEqual(told, [true, undefined, undefined])
})

test('the card is there at once with the whole path, and then says the short one', async () => {
  const told: (string | undefined)[] = []
  onApprovals({ request: (r) => told.push(r.inFolder), cleared: () => {}, place: (_id, file) => approvalPlace(folder, file) })
  const ask = (file_path: string) => holdApproval('s', { tool_name: 'Edit', tool_input: { file_path, old_string: 'a', new_string: 'b' } }, () => {}, () => {})
  const file = join(folder, 'src', 'orders.js')
  ask(file)
  assert.deepEqual(told, [undefined])
  for (const end = Date.now() + 5000; told.length < 2 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(told, [undefined, join('src', 'orders.js')])
  const [shown] = pendingApprovals()
  assert.equal(shown!.summary, file)
  // Answered before it was known: nothing is shown again.
  answerApproval(shown!.id, { behavior: 'allow' })
  ask(file)
  answerApproval(pendingApprovals()[0]!.id, { behavior: 'allow' })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(told.length, 3)
})
