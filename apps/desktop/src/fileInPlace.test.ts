import { test } from 'node:test'
import { replaceSuggestion } from '@oyakata/core'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { diskIsFull, isUnread, onDiskFull, prepareBackup, readJsonKeepingUnreadable, renameInTime, renameSyncInTime, savedFileProblems, takeFileWaits, tryWaiting, writeDone, writeFileInPlaceSync, writeOver, writeWaits } from './main/fileInPlace.ts'

const busy = (): Error => Object.assign(new Error('busy'), { code: 'EPERM' })

/** A rename that fails as busy the first `times` times. */
function busyFor(times: number): { calls: () => number; once: () => void } {
  let calls = 0
  return {
    calls: () => calls,
    once: () => {
      calls++
      if (calls <= times) throw busy()
    },
  }
}

test('a file busy for a moment is put in place once it is free', async () => {
  const r = busyFor(2)
  await renameInTime('a', 'b', () => true, async () => r.once())
  assert.equal(r.calls(), 3)
  const s = busyFor(2)
  renameSyncInTime('a', 'b', () => s.once())
  assert.equal(s.calls(), 3)
})

test('a file that stays busy is given up on, and another failure at once', async (t) => {
  const stays = busyFor(Infinity)
  const wait = t.mock.method(Atomics, 'wait', () => 'timed-out' as const)
  assert.throws(() => renameSyncInTime('a', 'b', () => stays.once()), /busy/)
  assert.equal(stays.calls(), 6)
  // Check the requested backoff independently of how long the test runner gets suspended.
  assert.deepEqual(wait.mock.calls.map((call) => call.arguments[3]), [30, 60, 120, 240, 480])
  const missing = busyFor(0)
  await assert.rejects(
    renameInTime('a', 'b', () => true, async () => {
      missing.once()
      throw Object.assign(new Error('gone'), { code: 'ENOENT' })
    }),
    /gone/,
  )
  assert.equal(missing.calls(), 1)
})

test('a write overtaken by a newer one stops trying', async () => {
  const r = busyFor(Infinity)
  await renameInTime('a-file-not-there', 'b', () => false, async () => r.once())
  assert.equal(r.calls(), 1)
})

/** A folder of its own for one test, removed after. */
function withFolder(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-inplace-'))
  try {
    run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a saved file is whole after a write, and a leftover half file does not hurt the next one', () => {
  withFolder((dir) => {
    const file = join(dir, 'state.json')
    writeFileSync(`${file}.tmp`, '{"half":')
    writeFileInPlaceSync(file, '{"whole":true}')
    assert.deepEqual(readJsonKeepingUnreadable(file), { whole: true })
    assert.equal(existsSync(`${file}.tmp`), false)
  })
})

test('a crash while writing leaves the old file as it was', () => {
  withFolder((dir) => {
    const file = join(dir, 'state.json')
    writeFileInPlaceSync(file, '{"old":true}')
    // The app went down after the half file was written, before it was put in place.
    writeFileSync(`${file}.tmp`, '{"new":tru')
    assert.deepEqual(readJsonKeepingUnreadable(file), { old: true })
  })
})

test('a file that is cut off, empty or not JSON is put aside, not written over', () => {
  for (const [name, text] of [['cut', '{"sessions":[{"id":"a"'], ['empty', ''], ['text', 'not json at all']] as const) {
    withFolder((dir) => {
      const file = join(dir, `${name}.json`)
      writeFileSync(file, text)
      assert.equal(readJsonKeepingUnreadable(file), null)
      assert.equal(existsSync(file), false)
      assert.equal(readFileSync(`${file}.unreadable`, 'utf8'), text)
      // The next save starts a new file and leaves the kept one alone.
      writeFileInPlaceSync(file, '{"fresh":1}')
      assert.deepEqual(readJsonKeepingUnreadable(file), { fresh: 1 })
      assert.equal(readFileSync(`${file}.unreadable`, 'utf8'), text)
    })
  }
})

test('no file is none, and a file with a byte order mark is read', () => {
  withFolder((dir) => {
    assert.equal(readJsonKeepingUnreadable(join(dir, 'none.json')), null)
    const file = join(dir, 'bom.json')
    writeFileSync(file, '﻿{"a":1}')
    assert.deepEqual(readJsonKeepingUnreadable(file), { a: 1 })
    assert.equal(existsSync(`${file}.unreadable`), false)
  })
})

test('a write that fails (the folder is gone) says so and leaves no half file', () => {
  withFolder((dir) => {
    assert.throws(() => writeFileInPlaceSync(join(dir, 'missing', 'state.json'), '{}'))
  })
})

test('a damaged file is read from the copy saved before it, and both are kept', () => {
  withFolder((dir) => {
    const file = join(dir, 'items.json')
    writeFileInPlaceSync(file, '{"n":1}')
    writeFileInPlaceSync(file, '{"n":2}')
    assert.equal(readFileSync(`${file}.bak`, 'utf8'), '{"n":1}')
    // What a power cut leaves of a file that never reached the disk.
    rmSync(file)
    writeFileSync(file, '\0\0\0\0')
    assert.deepEqual(readJsonKeepingUnreadable(file), { n: 1 })
    assert.equal(readFileSync(`${file}.unreadable`, 'utf8'), '\0\0\0\0')
    // In place again: the next start reads it without any further save.
    assert.equal(readFileSync(file, 'utf8'), '{"n":1}')
    assert.ok(savedFileProblems().some((p) => p.name === 'items.json' && p.what === 'restored'))
  })
})

test('a second damaged file does not replace the one put aside before', () => {
  withFolder((dir) => {
    const file = join(dir, 'bots.json')
    writeFileSync(file, 'first')
    readJsonKeepingUnreadable(file)
    writeFileSync(file, 'second')
    readJsonKeepingUnreadable(file)
    assert.equal(readFileSync(`${file}.unreadable`, 'utf8'), 'first')
    assert.equal(readdirSync(dir).filter((n) => n.startsWith('bots.json.unreadable')).length, 2)
  })
})

test('a file that cannot be read is never written over', () => {
  withFolder((dir) => {
    // A folder in the file's place: there, and not readable as a file, on every system.
    const file = join(dir, 'state.json')
    mkdirSync(file)
    writeFileSync(`${file}.bak`, '{"from":"before"}')
    assert.deepEqual(readJsonKeepingUnreadable(file), { from: 'before' })
    assert.equal(isUnread(file), true)
    assert.throws(() => writeFileInPlaceSync(file, '{}'), /could not be read/)
    assert.ok(savedFileProblems().some((p) => p.name === 'state.json' && p.what === 'held'))
  })
})

test('a file a newer version wrote is left as it is, and its copy before it is not used', () => {
  withFolder((dir) => {
    const file = join(dir, 'state.json')
    writeFileSync(`${file}.bak`, '{"version":2}')
    writeFileSync(file, '{"version":3}')
    const judge = (data: unknown) => ((data as { version: number }).version > 2 ? 'newer' as const : 'usable' as const)
    assert.equal(readJsonKeepingUnreadable(file, judge), null)
    assert.equal(isUnread(file), true)
    assert.throws(() => writeFileInPlaceSync(file, '{}'), /could not be read/)
    assert.equal(readFileSync(file, 'utf8'), '{"version":3}')
    assert.equal(existsSync(`${file}.unreadable`), false)
    assert.ok(savedFileProblems().some((p) => p.name === 'state.json' && p.what === 'newer'))
  })
})

test('JSON of a shape the reader cannot use is put aside, and a usable copy before it read', () => {
  withFolder((dir) => {
    const file = join(dir, 'bots.json')
    writeFileSync(`${file}.bak`, '{"ok":1}')
    writeFileSync(file, '[]')
    const judge = (data: unknown) => (Array.isArray(data) ? 'unusable' as const : 'usable' as const)
    assert.deepEqual(readJsonKeepingUnreadable(file, judge), { ok: 1 })
    assert.equal(readFileSync(`${file}.unreadable`, 'utf8'), '[]')
    assert.equal(readFileSync(file, 'utf8'), '{"ok":1}')
    // A copy before it that is no more usable is not used either.
    writeFileSync(`${file}.bak`, '[]')
    writeFileSync(file, '[]')
    assert.equal(readJsonKeepingUnreadable(file, judge), null)
  })
})

test('a process stopped while saving leaves a whole file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-inplace-'))
  try {
    const file = join(dir, 'state.json')
    const script = join(dir, 'save.mjs')
    const helper = pathToFileURL(join(import.meta.dirname, 'main', 'fileInPlace.ts')).href
    writeFileSync(
      script,
      `import { writeFileInPlaceSync } from ${JSON.stringify(helper)}
for (let n = 0; ; n++) {
  writeFileInPlaceSync(process.argv[2], JSON.stringify({ n, text: 'x'.repeat(200_000) }))
  if (n === 3) process.stdout.write('saving')
}
`,
    )
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script, file], { stdio: ['ignore', 'pipe', 'inherit'] })
    const ended = new Promise((done) => child.once('exit', done))
    await new Promise((started) => child.stdout.once('data', started))
    await new Promise((later) => setTimeout(later, 100))
    child.kill('SIGKILL')
    await ended
    const read = readJsonKeepingUnreadable(file) as { n: number; text: string }
    assert.ok(read.n >= 2)
    assert.equal(read.text.length, 200_000)
    assert.equal(existsSync(`${file}.unreadable`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file another program cuts while it is written over is not filled out with zeros', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-full-'))
  try {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'a longer text that was there')
    await writeOver(file, Buffer.from('a text of middling length'), null, async (handle, data, position) => {
      const { bytesWritten } = await handle.write(data, 0, data.length, position)
      writeFileSync(file, 'cut')
      return bytesWritten
    })
    assert.equal(readFileSync(file, 'utf8'), 'cut')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a save leaves what another program writes over it, and says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-beside-'))
  try {
    const file = join(dir, 'a.txt')
    const old = 'what was there'
    for (const mine of ['mine', 'a much longer text, as the person typed it']) {
      for (const theirs of ['them', 'theirs is a bit longer', 'theirs is much, much longer than what the person typed', '']) {
        // In one part, and in parts of 3 bytes with the other program after the first.
        for (const part of [Infinity, 3]) {
          writeFileSync(file, old)
          let writes = 0
          const said = await writeOver(file, Buffer.from(mine), Buffer.from(old), async (handle, data, position) => {
            const { bytesWritten } = await handle.write(data, 0, Math.min(part, data.length), position)
            if (!writes++) writeFileSync(file, theirs)
            return bytesWritten
          })
          if (part === Infinity) assert.deepEqual({ said, holds: readFileSync(file, 'utf8') }, { said: 'changed', holds: theirs })
          else assert.equal(readFileSync(file, 'utf8').includes('\0'), false)
          if (part === Infinity) assert.equal(writes, 1, 'the text is written in one go')
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a save to a file another program moved away meanwhile is not one that was made', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-moved-'))
  try {
    const file = join(dir, 'a.txt')
    for (const theirs of ['theirs', null]) {
      writeFileSync(file, 'what was there')
      rmSync(file + '.old', { force: true })
      const said = await writeOver(file, Buffer.from('mine'), Buffer.from('what was there'), async (handle, data, position) => {
        renameSync(file, file + '.old')
        if (theirs !== null) writeFileSync(file, theirs)
        return (await handle.write(data, 0, data.length, position)).bytesWritten
      })
      assert.equal(said, 'changed')
      assert.equal(existsSync(file) ? readFileSync(file, 'utf8') : null, theirs)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a save does not cut off what another program adds to the end meanwhile', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-beside-'))
  try {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'what was there')
    const said = await writeOver(file, Buffer.from('mine'), Buffer.from('what was there'), async (handle, data, position) => {
      const { bytesWritten } = await handle.write(data, 0, data.length, position)
      appendFileSync(file, ', and more')
      return bytesWritten
    })
    assert.equal(said, 'changed')
    assert.ok(readFileSync(file, 'utf8').endsWith(', and more'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a review suggestion does not overwrite work between reading the file and writing it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-suggestion-'))
  try {
    const file = join(dir, 'text')
    writeFileSync(file, 'top\nold\nend')
    const before = readFileSync(file)
    const replacement = replaceSuggestion(before.toString(), { start: 2, before: ['old'] }, ['new'])
    assert.equal(replacement, 'top\nnew\nend')
    writeFileSync(file, 'top\nold\nmore work')
    assert.equal(await writeOver(file, Buffer.from(replacement), before), 'changed')
    assert.equal(readFileSync(file, 'utf8'), 'top\nold\nmore work')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file that no longer holds what was expected is not written over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-beside-'))
  try {
    const file = join(dir, 'a.txt')
    for (const now of ['other text', 'was there', 'what was there and more', '']) {
      writeFileSync(file, now)
      assert.equal(await writeOver(file, Buffer.from('mine'), Buffer.from('what was there')), 'changed')
      assert.equal(readFileSync(file, 'utf8'), now)
    }
    writeFileSync(file, 'what was there')
    assert.equal(await writeOver(file, Buffer.from('mine, and longer than it was'), Buffer.from('what was there')), 'written')
    assert.equal(readFileSync(file, 'utf8'), 'mine, and longer than it was')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a full disk takes nothing from what another program wrote meanwhile', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-beside-'))
  try {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'what was there')
    const theirs = 'theirs is longer than what was there'
    await assert.rejects(
      writeOver(file, Buffer.from('a much longer text, as the person typed it'), Buffer.from('what was there'), async () => {
        writeFileSync(file, theirs)
        throw full()
      }),
      { code: 'ENOSPC' },
    )
    assert.equal(readFileSync(file, 'utf8'), theirs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const full = (): Error => Object.assign(new Error('full'), { code: 'ENOSPC' })

test('a short write does not resume over an append', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-append-'))
  try {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'old text')
    const said = await writeOver(file, Buffer.from('new text from the editor'), Buffer.from('old text'), async (handle, data, position) => {
      const { bytesWritten } = await handle.write(data, 0, position ? data.length : 3, position)
      if (!position) appendFileSync(file, ' more')
      return bytesWritten
    })
    assert.equal(said, 'changed')
    assert.equal(readFileSync(file, 'utf8'), 'old text more')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed save leaves a concurrent append intact, even after a partial write', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-append-'))
  try {
    const file = join(dir, 'a.txt')
    const old = 'original'
    const mine = 'replacement message'
    for (const bytes of [0, 3, 8, 12]) {
      writeFileSync(file, old)
      await assert.rejects(
        writeOver(file, Buffer.from(mine), Buffer.from(old), async (handle, data, position) => {
          if (!position && bytes) return (await handle.write(data, 0, bytes, position)).bytesWritten
          appendFileSync(file, ' and more')
          throw full()
        }),
        { code: 'ENOSPC' },
      )
      // Beyond the old end, removing extra bytes would mean moving someone else's append.
      assert.equal(readFileSync(file, 'utf8'), old + mine.slice(old.length, bytes) + ' and more')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file written over keeps its old text when the disk is full', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-full-'))
  try {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'what was there')
    // Some of it goes in, over what was there, then there is no more room.
    let calls = 0
    await assert.rejects(
      writeOver(file, Buffer.from('a much longer text than what was there before'), null, async (handle, data, position) => {
        if (calls++) throw full()
        return (await handle.write(data, 0, 3, position)).bytesWritten
      }),
      { code: 'ENOSPC' },
    )
    assert.equal(readFileSync(file, 'utf8'), 'what was there')
    // The partial write grew the file. Only those extra bytes should be removed.
    await assert.rejects(
      writeOver(file, Buffer.from('a much longer text than before'), null, async (handle, data, position) => {
        if (position) throw full()
        return (await handle.write(data, 0, 20, position)).bytesWritten
      }),
      { code: 'ENOSPC' },
    )
    assert.equal(readFileSync(file, 'utf8'), 'what was there')
    await writeOver(file, Buffer.from('a much longer text than what was there before'), null)
    assert.equal(readFileSync(file, 'utf8'), 'a much longer text than what was there before')
    await writeOver(file, Buffer.from('short'), null)
    assert.equal(readFileSync(file, 'utf8'), 'short')
    await writeOver(file, Buffer.alloc(0), null)
    assert.equal(readFileSync(file, 'utf8'), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('what finds the disk full waits for room, told once, until it is written', () => {
  const said: boolean[] = []
  const stop = onDiskFull((now) => said.push(now))
  let room = false
  try {
    const again = (file: string) => () => {
      if (!room) throw full()
      writeDone(file)
    }
    writeWaits('one', again('one'))
    writeWaits('two', again('two'))
    writeWaits('one', again('one'))
    tryWaiting()
    assert.deepEqual(said, [true])
    assert.equal(diskIsFull(), true)
    room = true
    tryWaiting()
    assert.deepEqual(said, [true, false])
    assert.equal(diskIsFull(), false)
  } finally {
    writeDone('one')
    writeDone('two')
    stop()
  }
})

test('a backup made off the thread is a second name or a copy, and leaves the one there is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-backup-'))
  const file = join(dir, 'state.json')
  const part = join(dir, 'state.json.bak.part')
  const read = (path: string) => readFileSync(path, 'utf8')
  const refused = () => Promise.reject(Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }))
  try {
    writeFileSync(`${file}.bak`, 'the only copy')
    assert.equal(await prepareBackup(file, part), false)
    writeFileSync(file, 'one')
    assert.equal(await prepareBackup(file, part), true)
    assert.equal(read(part), 'one')
    // A disk without second names gets a copy, over one left before.
    writeFileSync(file, 'two')
    assert.equal(await prepareBackup(file, part, refused), true)
    assert.equal(read(part), 'two')
    assert.equal(read(`${file}.bak`), 'the only copy')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the waits for files are added up until asked for, with the longest named', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-waits-'))
  const file = join(dir, 'state.json')
  try {
    takeFileWaits()
    assert.equal(takeFileWaits(), null)
    // Neither touches the disk: a busy one may hold up a real write for longer than the long wait.
    const held = (ms: number) => () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    renameSyncInTime(join(dir, 'other.json.7.tmp'), join(dir, 'other.json'), held(20))
    renameSyncInTime(`${file}.7.tmp`, file, held(400))
    const waits = takeFileWaits()!
    assert.equal(waits.longest, 'state.json')
    assert.ok(waits.longestMs >= 390 && waits.ms > waits.longestMs)
    assert.equal(takeFileWaits(), null)
    // One that fails has waited too.
    assert.throws(() => writeFileInPlaceSync(join(dir, 'none', 'lost.json'), '{}'))
    assert.equal(takeFileWaits()?.longest, 'lost.json')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
