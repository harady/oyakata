// What a session host leaves of why it ended, and what the app's log says of one that went (src/shared/hostEnd.ts).
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { errorMark, HOST_END_FILE, hostEndSaid, hostLostLine, takeHostEnd, writeHostEnd } from './shared/hostEnd.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-host-end-'))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

test('an error is told by its kind and its places, never by what it says or by a folder', () => {
  const err = Object.assign(new TypeError('cannot read C:\\Users\\someone\\secret.txt'), { code: 'EBUSY' })
  err.stack = `TypeError: cannot read C:\\Users\\someone\\secret.txt
    at Socket.<anonymous> (C:\\Users\\someone\\a folder\\host.js:12:34)
    at /home/someone/app/host.js:5:6
    at node:internal/stream_base_commons:191:23`
  assert.equal(errorMark(err), 'TypeError EBUSY at host.js:12:34 < host.js:5:6 < node:internal/stream_base_commons:191:23')
  assert.equal(errorMark('a word thrown'), 'unknown')
  assert.equal(errorMark(null), 'unknown')
  assert.equal(errorMark({ name: 'C:\\Users\\someone', code: 'a b' }), 'unknown')
})

test('the note is taken away as it is read, and says why, in numbers', () => {
  writeHostEnd(dir, 'error', 44, new RangeError('said'))
  assert.deepEqual(readdirSync(dir), [HOST_END_FILE])
  assert.ok(!readFileSync(join(dir, HOST_END_FILE), 'utf8').includes('said'))
  const end = takeHostEnd(dir)
  assert.equal(end?.pid, process.pid)
  assert.equal(end?.programs, 44)
  assert.match(end?.error ?? '', /^RangeError at hostEnd\.test\.ts:\d+:\d+/)
  assert.ok(end && end.usedMB > 0 && end.heapMB > 0 && end.freeMB > 0)
  assert.match(hostEndSaid(end), /^an error nothing took \(RangeError at .*\), after \d+ s, running 44 programs, using \d+ MB/)
  assert.equal(readdirSync(dir).length, 0)
  assert.equal(takeHostEnd(dir), null)
})

test('a note that is not one is not repeated in the log', () => {
  for (const text of ['', 'null', '{"why":"C:\\\\Users"}', '{"why":"toString"}']) {
    writeFileSync(join(dir, HOST_END_FILE), text)
    assert.equal(takeHostEnd(dir), null)
    rmSync(join(dir, HOST_END_FILE), { force: true })
  }
  writeFileSync(join(dir, HOST_END_FILE), JSON.stringify({ why: 'pipe', error: 'C:\\Users\\someone', seconds: 'x' }))
  const end = takeHostEnd(dir)
  assert.equal(end?.error, undefined)
  assert.equal(end?.seconds, 0)
})

test('nowhere to write it, the host ends all the same', () => {
  writeHostEnd(join(dir, 'not', 'there'), 'waited', 0)
})

test('one that said nothing is told by what the app saw, one of an earlier version as one that cannot say', () => {
  assert.equal(
    hostLostLine(null, { programs: 41, endedBefore: [1, 1, undefined], freeMB: 15000, exit: 1, load: { usedMB: 120, heapMB: 40, secondsAgo: 31 } }),
    'The session host stopped on its own: it left no reason (it may have been ended from outside, or have crashed); it ran 41 programs, and 3 more had ended just before (code 1, none); its exit code 1; it used 120 MB (heap 40 MB) 31 s before; 15000 MB free on the computer',
  )
  assert.equal(
    hostLostLine(null, { programs: 0, endedBefore: [], freeMB: 1, exit: 'runs' }),
    'The session host stopped on its own: why is not known (a host of an earlier version does not say); it ran 0 programs; its process runs on; 1 MB free on the computer',
  )
})
