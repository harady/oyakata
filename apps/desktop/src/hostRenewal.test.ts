// Which session hosts of earlier versions the app goes on with (shared/hostRenewal.ts), and that a
// change of what the host runs does not go out with nobody having decided about the sessions
// running (scripts/host-changes.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FIRST_KEPT_HOSTS, HOST_RENEWAL, whyReplaced } from './shared/hostRenewal.ts'

const { changedSince } = (await import(new URL('../../../scripts/host-changes.mjs', import.meta.url).href)) as {
  changedSince: (decided: Record<string, unknown>, now: Record<string, unknown>) => string[]
}

const own = { fingerprint: 'aaaaaaaaaaaaaaaa', installed: true }
const other = 'bbbbbbbbbbbbbbbb'
const terminals = [{}]

test('a host an earlier version left running goes on with its sessions, unless its number is too low', () => {
  assert.equal(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL, terminals }, own), null)
  // A later version's, found by an earlier one put back.
  assert.equal(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL + 1, terminals }, own), null)
  assert.match(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL - 1, terminals }, own) ?? '', /cannot go on/)
})

test('a host that says no number is replaced, but for those of the version before the numbers', () => {
  assert.match(whyReplaced({ fingerprint: other, terminals }, own) ?? '', /cannot go on/)
  assert.match(whyReplaced({ fingerprint: other, renewal: '1', terminals }, own) ?? '', /cannot go on/)
  // They count as number 1, too low since 0.1.28.
  for (const fingerprint of FIRST_KEPT_HOSTS) assert.match(whyReplaced({ fingerprint, terminals }, own) ?? '', /\(1 < /)
})

test('a host that runs nothing is replaced by the new one: no session is started again for it', () => {
  assert.equal(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL, terminals: [] }, own), 'it runs nothing')
  assert.equal(whyReplaced({ fingerprint: own.fingerprint, terminals: [] }, own), null)
  // Not while something it was asked to end runs on: no other host could end that.
  assert.equal(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL, terminals: [], ending: [{ id: 's_1', pid: 7 }] }, own), null)
})

test('a development build runs the host it was built with', () => {
  assert.match(whyReplaced({ fingerprint: other, renewal: HOST_RENEWAL, terminals }, { ...own, installed: false }) ?? '', /development build/)
  assert.equal(whyReplaced({ fingerprint: own.fingerprint, terminals }, { ...own, installed: false }), null)
})

test('a host of the same code, or one whose code cannot be told, goes on', () => {
  assert.equal(whyReplaced({ fingerprint: own.fingerprint, terminals }, own), null)
  assert.equal(whyReplaced({ terminals }, own), null)
  assert.equal(whyReplaced({ fingerprint: other, terminals }, { ...own, fingerprint: '' }), null)
})

test('the number in the source is the one that was decided on', () => {
  const decided = JSON.parse(readFileSync(new URL('../host-renewal.json', import.meta.url), 'utf8')) as { renewal: number; why: string }
  assert.equal(decided.renewal, HOST_RENEWAL, 'HOST_RENEWAL was changed: node scripts/host-changes.mjs --decided "<why>"')
  assert.ok(decided.why)
})

test('a change of the script, the terminal library or Electron is told', () => {
  const decided = { script: 'a', terminalLibrary: '1.1.0, patch b, Windows part c', electron: '45.6.1' }
  assert.deepEqual(changedSince(decided, { ...decided, files: ['more'] }), [])
  assert.deepEqual(changedSince(decided, { ...decided, script: 'b' }), ["the host's script"])
  assert.deepEqual(changedSince(decided, { ...decided, terminalLibrary: '1.1.0, patch b, Windows part d' }), ['the terminal library'])
  assert.deepEqual(changedSince(decided, { ...decided, electron: '45.6.2' }), ['Electron'])
})
