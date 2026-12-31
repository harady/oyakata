// A small file kept as its newest text: written off the thread, one write at a time.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { link, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { diskIsFull, readJsonKeepingUnreadable, tryWaiting, writeWhole } from './main/fileInPlace.ts'
import { LatestFile } from './main/latestFile.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-latest-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let made = 0
const newFile = (steps?: ConstructorParameters<typeof LatestFile>[1]) => {
  const path = join(dir, `${++made}.json`)
  return { path, kept: new LatestFile(() => path, steps), read: () => readFileSync(path, 'utf8') }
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

const failure = (code: string) => Object.assign(new Error(code), { code })
/** Something to stop at: `reached` once it is there, which goes on after `go()`. */
const stop = () => {
  let there!: () => void
  let go!: () => void
  const reached = new Promise<void>((done) => (there = done))
  const gone = new Promise<void>((done) => (go = done))
  return { reached, go, wait: () => (there(), gone) }
}

test('as the app ends, a text being put in place at that moment does not stay', async () => {
  // Stopped just after the disk has put the other text in place, and just before it does.
  for (const replaced of [true, false]) {
    const at = stop()
    let held = false
    const { kept, read } = newFile({
      rename: async (from, to) => {
        if (!held) return rename(from, to)
        if (replaced) await rename(from, to)
        await at.wait()
        if (!replaced) await rename(from, to)
      },
    })
    kept.save('A')
    await kept.onItsWay()
    held = true
    kept.save('B')
    await at.reached
    // Back to what was last written: the file holds B, or is about to.
    kept.save('A')
    kept.writeNow()
    assert.equal(read(), 'A')
    held = false
    at.go()
    await kept.onItsWay()
    assert.equal(read(), 'A')
  }
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])
})

test('a text saved while another fails is written, and the one that failed not over and over', async () => {
  const at = stop()
  const tried: string[] = []
  const { kept, read } = newFile({
    write: async (file, text) => {
      tried.push(text)
      if (text === 'B') await at.wait()
      if (text === 'B' || text === 'D') throw failure('EIO')
      return writeWhole(file, text)
    },
  })
  kept.save('A')
  await kept.onItsWay()
  kept.save('B')
  await at.reached
  kept.save('C')
  at.go()
  await kept.onItsWay()
  assert.equal(read(), 'C')
  kept.save('D')
  await kept.onItsWay()
  assert.equal(kept.onItsWay(), null)
  assert.deepEqual(tried, ['A', 'B', 'C', 'D'])
})

test('a full disk is no longer said once what waited is not to be written any more', async () => {
  let full = false
  const at = stop()
  const { kept, read } = newFile({
    write: async (file, text) => {
      if (text === 'E') await at.wait()
      if (full) throw failure('ENOSPC')
      return writeWhole(file, text)
    },
  })
  kept.save('C')
  await kept.onItsWay()
  full = true
  kept.save('D')
  await kept.onItsWay()
  assert.equal(diskIsFull(), true)
  kept.save('C')
  assert.equal(diskIsFull(), false)
  // Likewise when it goes back while the write is still failing.
  kept.save('E')
  await at.reached
  kept.save('C')
  at.go()
  await kept.onItsWay()
  assert.equal(diskIsFull(), false)
  // One still to be written is, once there is room.
  kept.save('F')
  await kept.onItsWay()
  assert.equal(diskIsFull(), true)
  full = false
  tryWaiting()
  await kept.onItsWay()
  assert.equal(diskIsFull(), false)
  assert.equal(read(), 'F')
})

test('after a failed restore, the old backup stays until a replacement has landed', async () => {
  let refuse = true
  const { path, kept, read } = newFile({
    backup: true,
    rename: async (from, to) => {
      if (refuse && to === path) throw failure('EIO')
      await rename(from, to)
    },
  })
  writeFileSync(path, '{')
  writeFileSync(path + '.bak', '1')
  mkdirSync(path + '.tmp')
  assert.equal(readJsonKeepingUnreadable(path), 1)
  rmdirSync(path + '.tmp')
  kept.save('2')
  await kept.onItsWay()
  assert.equal(read(), '{')
  assert.equal(readFileSync(path + '.bak', 'utf8'), '1')
  refuse = false
  kept.save('3')
  await kept.onItsWay()
  assert.equal(read(), '3')
  assert.equal(readFileSync(path + '.bak', 'utf8'), '1')
  kept.save('4')
  await kept.onItsWay()
  assert.equal(readFileSync(path + '.bak', 'utf8'), '3')
})

test('with a backup, the file and the one before it are both kept, also as the app ends', async () => {
  const { path, kept, read } = newFile({ backup: true })
  const before = () => readFileSync(`${path}.bak`, 'utf8')
  assert.equal(await kept.saved('one'), true)
  assert.equal(existsSync(`${path}.bak`), false)
  assert.equal(await kept.saved('two'), true)
  assert.deepEqual([read(), before()], ['two', 'one'])
  // Written twice as it is told to be: the backup says the newest too.
  kept.writeNow('three')
  assert.deepEqual([read(), before()], ['three', 'two'])
  kept.writeNow('three')
  assert.deepEqual([read(), before()], ['three', 'three'])
  assert.equal(await kept.saved('four'), true)
  assert.deepEqual([read(), before()], ['four', 'three'])
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])
})

test('a write overtaken at any step of its backup changes neither the file nor the backup', async () => {
  // Stopped before and after each step on the disk: the second name, the backup's place, the file's.
  for (const step of ['link', 'backup', 'file']) {
    for (const done of [false, true]) {
      const at = stop()
      let held = false
      const holding = (mine: boolean, work: () => Promise<void>) => async () => {
        if (!held || !mine) return work()
        if (done) await work()
        await at.wait()
        if (!done) await work()
      }
      const { path, kept, read } = newFile({
        backup: true,
        link: (from, to) => holding(step === 'link', () => link(from, to))(),
        rename: (from, to) => holding(step === (to.endsWith('.bak') ? 'backup' : 'file'), () => rename(from, to))(),
      })
      const before = () => readFileSync(`${path}.bak`, 'utf8')
      const said = `${step}, ${done ? 'after' : 'before'} it`
      await kept.saved('0')
      await kept.saved('1')
      held = true
      kept.save('2')
      await at.reached
      kept.writeNow('3')
      // The older one was in place already only when its last step was done.
      const wanted = ['3', step === 'file' && done ? '2' : '1']
      assert.deepEqual([read(), before()], wanted, said)
      held = false
      at.go()
      await kept.onItsWay()
      assert.equal(read(), '3', said)
      // Written once more where it was in place all the same: then the backup is the newest too.
      assert.ok([wanted[1], '3'].includes(before()), said)
    }
  }
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])
})

test('the only copy stays when the file is not there, until the file is', async () => {
  const at = stop()
  const { path, kept, read } = newFile({
    backup: true,
    rename: async (from, to) => {
      await at.wait()
      return rename(from, to)
    },
  })
  writeFileSync(`${path}.bak`, 'the only copy')
  kept.save('new')
  await at.reached
  assert.equal(existsSync(path), false)
  assert.equal(readFileSync(`${path}.bak`, 'utf8'), 'the only copy')
  at.go()
  await kept.onItsWay()
  assert.deepEqual([read(), readFileSync(`${path}.bak`, 'utf8')], ['new', 'the only copy'])
})

test('a backup that cannot be put in place leaves the one there, and the file is written', async () => {
  const { path, kept, read } = newFile({
    backup: true,
    rename: (from, to) => (to.endsWith('.bak') ? Promise.reject(failure('EIO')) : rename(from, to)),
  })
  writeFileSync(path, 'one')
  copyFileSync(path, `${path}.bak`)
  assert.equal(await kept.saved('two'), true)
  assert.equal(await kept.saved('three'), true)
  assert.deepEqual([read(), readFileSync(`${path}.bak`, 'utf8')], ['three', 'one'])
})

test('a save is said to be written only once the file holds it or a later one', async () => {
  let fails = false
  const { kept, read } = newFile({ write: (file, text) => (fails ? Promise.reject(failure('EIO')) : writeWhole(file, text)) })
  const [first, second] = await Promise.all([kept.saved('1'), kept.saved('2')])
  assert.deepEqual([first, second, read()], [true, true, '2'])
  fails = true
  assert.equal(await kept.saved('3'), false)
  assert.equal(await kept.saved('2'), true)
})
