// A small file kept as its newest text: written off the thread, one write at a time.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { LatestFile } from './main/latestFile.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-latest-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let made = 0
const newFile = () => {
  const path = join(dir, `${++made}.json`)
  return { path, kept: new LatestFile(() => path), read: () => readFileSync(path, 'utf8') }
}

test('the thread goes on while it is written, and the newest text is there in the end', async () => {
  const { path, kept, read } = newFile()
  writeFileSync(path, 'before')
  for (let i = 0; i < 50; i++) kept.save(`${i}`)
  assert.equal(read(), 'before')
  await kept.onItsWay()
  assert.equal(read(), '49')
  assert.equal(kept.onItsWay(), null)
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])
})

test('an older text never lands on a newer one, and none is ever half there', async () => {
  const { kept, read } = newFile()
  const text = (i: number) => JSON.stringify({ i, filler: 'x'.repeat(200_000) })
  kept.save(text(0))
  await kept.onItsWay()
  let last = 0
  for (let i = 1; i <= 60; i++) {
    kept.save(text(i))
    await new Promise((done) => setTimeout(done, i % 4))
    let now = last
    // Windows refuses a look at the very moment it is replaced.
    try { now = (JSON.parse(read()) as { i: number }).i } catch (err) { if (!(err as NodeJS.ErrnoException).code) throw err }
    assert.ok(now >= last, `${now} after ${last}`)
    last = now
  }
  await kept.onItsWay()
  assert.equal((JSON.parse(read()) as { i: number }).i, 60)
})

test('a text the file holds already is not written again', async () => {
  const { path, kept } = newFile()
  kept.save('same')
  await kept.onItsWay()
  rmSync(path)
  kept.save('same')
  assert.equal(kept.onItsWay(), null)
  assert.ok(!existsSync(path))
})

test('as the app ends the newest is written at once, and a write still on its way does not undo it', async () => {
  for (const pause of [0, 1, 2, 5]) {
    const { kept, read } = newFile()
    kept.save('older')
    if (pause) await new Promise((done) => setTimeout(done, pause))
    kept.save('newest')
    kept.writeNow()
    assert.equal(read(), 'newest')
    await kept.onItsWay()
    assert.equal(read(), 'newest')
  }
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])
})

test('what could not be written is written with the next change', async () => {
  const { path, kept, read } = newFile()
  // A folder in its way.
  mkdirSync(path)
  mkdirSync(join(path, 'inside'))
  kept.save('one')
  await kept.onItsWay()
  assert.equal(kept.onItsWay(), null)
  rmdirSync(join(path, 'inside'))
  rmdirSync(path)
  kept.save('one')
  await kept.onItsWay()
  assert.equal(read(), 'one')
})
