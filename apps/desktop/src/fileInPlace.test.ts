import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isUnread, readJsonKeepingUnreadable, renameInTime, renameSyncInTime, savedFileProblems, writeFileInPlaceSync } from './main/fileInPlace.ts'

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
