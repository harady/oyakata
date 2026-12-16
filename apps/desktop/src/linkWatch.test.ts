import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASK_MS, LinkWatch, pause, QUIET_MS, tryNow } from './renderer/src/mobile/linkWatch.ts'

// Whether the phone still reaches its computer (see mobile/linkWatch.ts).

function watch(probe: () => Promise<unknown>) {
  const seen = { now: 1_000, lost: 0, asked: 0 }
  const link = new LinkWatch({ probe: () => (seen.asked++, probe()), lose: () => seen.lost++, now: () => seen.now })
  return { seen, link }
}
const never = () => new Promise<never>(() => {})

test('asked only once it has been quiet, and kept when it answers', async () => {
  const { seen, link } = watch(async () => 'here')
  link.tick()
  assert.equal(seen.asked, 0, 'not before anything was heard: there is no connection to look after')
  link.heard()
  seen.now += QUIET_MS - 1
  link.tick()
  assert.equal(seen.asked, 0)
  seen.now += 1
  link.tick()
  await link.check(20)
  assert.equal(seen.asked, 1, 'one question at a time')
  assert.equal(seen.lost, 0)
  assert.equal(link.lastHeard(), seen.now)
})

test('asked now and then even while it goes on sending, so a relay hears from the phone', async () => {
  const { seen, link } = watch(async () => 'here')
  link.heard()
  for (let i = 0; i < ASK_MS / 5_000 - 1; i++) {
    seen.now += 5_000
    link.heard()
    link.tick()
  }
  assert.equal(seen.asked, 0)
  seen.now += 5_000
  link.heard()
  link.tick()
  assert.equal(seen.asked, 1)
  await link.check(20)
})

test('with no answer, the connection is let go once, and not asked again until something is heard', async () => {
  const { seen, link } = watch(never)
  link.heard()
  await link.check(20)
  assert.equal(seen.lost, 1)
  seen.now += QUIET_MS * 2
  link.tick()
  assert.equal(seen.asked, 1)
})

test('with no answer while what was written is still going out, it is not let go; once that stops going, it is', async () => {
  let queued = 900_000
  const seen = { lost: 0 }
  const link = new LinkWatch({ probe: never, unsentBytes: () => queued, lose: () => seen.lost++ })
  link.heard()
  const slow = link.check(20)
  queued -= 100_000
  await slow
  assert.equal(seen.lost, 0, 'a photo going down a slow line')
  const stuck = link.check(20)
  await stuck
  assert.equal(seen.lost, 1, 'nothing more went out')
})

test('a question that fails lets it go at once', async () => {
  const { seen, link } = watch(async () => Promise.reject(new Error('gone')))
  link.heard()
  await link.check(20)
  assert.equal(seen.lost, 1)
})

test('something else heard while the answer is out: the connection is there', async () => {
  const { seen, link } = watch(never)
  link.heard()
  const asking = link.check(20)
  seen.now += 5
  link.heard()
  await asking
  assert.equal(seen.lost, 0)
})

test('a wait ends by itself, or as soon as there is reason to try', async () => {
  await pause(5)
  const start = Date.now()
  const waits = Promise.all([pause(60_000), pause(60_000)])
  tryNow()
  await waits
  assert.ok(Date.now() - start < 1_000)
})
