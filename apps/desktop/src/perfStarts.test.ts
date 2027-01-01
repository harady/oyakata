import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { HungStart, MADE_ANEW_SAID, onceMoreIfHung, startWithoutPage } from '../e2e/perf-starts.mjs'

/** Work that hangs the first `times` times it is done, and what was noted of it. */
function hangs(times: number) {
  const noted: unknown[] = []
  let done = 0
  const work = async () => {
    if (done++ < times) throw new HungStart({ start: 'first', at: done })
    return done
  }
  return { noted, count: () => done, run: () => onceMoreIfHung(work, (seen: unknown) => noted.push(seen)) as Promise<number> }
}

test('a start that hung is noted and made again once', async () => {
  const none = hangs(0)
  assert.equal(await none.run(), 1)
  assert.equal(none.noted.length, 0)
  const once = hangs(1)
  assert.equal(await once.run(), 2)
  assert.deepEqual(once.noted, [{ start: 'first', at: 1 }])
})

test('one that hangs again is noted too, and fails', async () => {
  const twice = hangs(2)
  await assert.rejects(twice.run(), HungStart)
  assert.equal(twice.noted.length, 2)
  assert.equal(twice.count(), 2)
})

const went = { start: 'first', ended: null, windows: 1, printed: '', log: 'info Oyakata started' }

test('a start whose window the app made anew is one that hung, and is made again', () => {
  const said: string[] = []
  const hung = startWithoutPage({ ...went, log: `info Oyakata started\nwarn ${MADE_ANEW_SAID}` }, (line: string) => said.push(line))
  assert.ok(hung instanceof HungStart)
  assert.deepEqual((hung as unknown as { seen: unknown }).seen, { start: 'first', windowMadeAnew: true })
  assert.equal(said.length, 0)
  assert.ok(readFileSync(new URL('./main/notDrawn.ts', import.meta.url), 'utf8').includes(`'${MADE_ANEW_SAID}'`), 'the words are those the app logs')
})

test('a page gone for another reason is told with how the app ended, what it printed and its log', () => {
  const said: string[] = []
  const say = (line: string) => said.push(line)
  assert.equal(startWithoutPage({ ...went, ended: { code: 3, signal: null }, windows: 0, printed: Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') }, say), null)
  assert.match(said[0]!, /\(first\) went\. The app ended: exit code 3, signal null, with 0 window/)
  assert.ok(said[1]!.endsWith('line 29') && !said[1]!.includes('line 19'), 'the last lines only')
  assert.match(said[2]!, /info Oyakata started/)
  said.length = 0
  assert.equal(startWithoutPage({ ...went, log: null }, say), null)
  assert.match(said[0]!, /The app runs on, with 1 window/)
  assert.match(said[2]!, /\(nothing\)/)
})

test('any other failure is not tried again', async () => {
  let done = 0
  const noted: unknown[] = []
  await assert.rejects(onceMoreIfHung(async () => { done++; throw new Error('no window') }, (seen: unknown) => noted.push(seen)), /no window/)
  assert.equal(done, 1)
  assert.equal(noted.length, 0)
})
