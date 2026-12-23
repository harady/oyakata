import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepWatching, watchUntilGone } from './main/folderWatch.ts'

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const until = async (fn: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; !fn() && Date.now() < end;) await wait(50)
  return fn()
}
const place = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-watch-')))
  const folder = join(root, 'out')
  mkdirSync(folder)
  return { root, folder }
}

test('what changes in the folder is told by its name, until closed', async () => {
  const { root, folder } = place()
  const told: (string | null)[] = []
  const watching = keepWatching(folder, {}, (name) => told.push(name))
  await wait(300)
  writeFileSync(join(folder, 'a.txt'), 'a')
  assert.ok(await until(() => told.includes('a.txt'), 5000), JSON.stringify(told))
  watching.close()
  await wait(200)
  const before = told.length
  writeFileSync(join(folder, 'b.txt'), 'b')
  await wait(500)
  assert.equal(told.length, before)
  rmSync(root, { recursive: true, force: true })
})

test('a folder that is not there cannot be watched', () => {
  const { root } = place()
  assert.throws(() => keepWatching(join(root, 'none'), {}, () => {}))
  rmSync(root, { recursive: true, force: true })
})

// Elsewhere the system ends the watch of a deleted folder by itself, and says nothing of it.
test('a deleted folder is told once, costs nothing after, and is watched again once it is back', { skip: process.platform !== 'win32' }, async () => {
  for (const recursive of [false, true]) {
    const { root, folder } = place()
    const told: (string | null)[] = []
    let gone = 0
    const watching = keepWatching(folder, { recursive }, (name) => told.push(name), (lookedFor) => { if (lookedFor) gone++ })
    await wait(300)
    rmSync(folder, { recursive: true })
    assert.ok(await until(() => gone === 1, 3000))
    const from = process.cpuUsage()
    await wait(1000)
    const { user, system } = process.cpuUsage(from)
    assert.equal(gone, 1)
    assert.ok(told.length < 5, `${told.length} tellings`)
    assert.ok(user + system < 400_000, `${(user + system) / 1000} ms of a processor in a second`)
    mkdirSync(folder)
    assert.ok(await until(() => told.at(-1) === null, 9000), 'told that it is back')
    writeFileSync(join(folder, 'a.txt'), 'a')
    assert.ok(await until(() => told.includes('a.txt'), 3000), JSON.stringify(told))
    watching.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('closed while its folder is away, it does not come back', { skip: process.platform !== 'win32' }, async () => {
  const { root, folder } = place()
  const told: (string | null)[] = []
  let gone = false
  const watching = keepWatching(folder, {}, (name) => told.push(name), () => { gone = true })
  await wait(300)
  rmSync(folder, { recursive: true })
  assert.ok(await until(() => gone, 3000))
  watching.close()
  mkdirSync(folder)
  const before = told.length
  await wait(6000)
  writeFileSync(join(folder, 'a.txt'), 'a')
  await wait(300)
  assert.equal(told.length, before)
  rmSync(root, { recursive: true, force: true })
})

test('a watch made for one time ends with an error', { skip: process.platform !== 'win32' }, async () => {
  const { root, folder } = place()
  let failed = ''
  watchUntilGone(folder, {}).on('error', (e: NodeJS.ErrnoException) => { failed += e.code })
  await wait(300)
  rmSync(folder, { recursive: true })
  assert.ok(await until(() => failed !== '', 3000))
  await wait(300)
  assert.equal(failed, 'ENOENT')
  rmSync(root, { recursive: true, force: true })
})
