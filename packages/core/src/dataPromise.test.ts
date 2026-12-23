// Going back one minor release through 1.x keeps what a newer version saved (docs/development.md,
// Saved data): a reader keeps the keys it does not know, and they are written back as they were.
// Each reader is given a key a later version might add, at every level it reads, and must keep it.
// STILL_DROPPED names the readers that do not keep them yet: take a line out when one is fixed.
// A reader that starts dropping them fails here, however it came to.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBot, parseItem, parseMobileDevices, parseState, parseTask, savedState } from './index.ts'

const LATER = '__fromLaterVersion'
const later = <T extends object>(o: T): T => ({ ...o, [LATER]: { any: ['value'] } })
const keeps = (o: unknown): boolean => !!o && typeof o === 'object' && LATER in o

/** Readers that still drop what they do not know, each to be fixed in a pull request of its own. */
const STILL_DROPPED = new Set<string>([])

const oldFile = (name: string): any => JSON.parse(readFileSync(new URL(`./oldData/${name}.json`, import.meta.url), 'utf8'))

test('the state keeps what it does not know, at every level, as it was', () => {
  const raw = oldFile('state-0.1.23')
  const given = later({
    ...raw,
    sessions: raw.sessions.map(later),
    workbenches: raw.workbenches.map(later),
    settings: later(raw.settings),
  })
  const written = savedState(parseState(given)!) as typeof given
  assert.deepEqual(written[LATER], given[LATER], 'the state itself')
  const sessions = written.sessions as object[]
  assert.ok(sessions.length > 0 && sessions.every(keeps), 'each session')
  assert.ok(written.workbenches.every(keeps), 'each workbench')
  assert.ok(keeps(written.settings), 'the settings')
  // Read again (going back up), it is still there.
  assert.ok(keeps(savedState(parseState(written)!)))
})

test('a key the state knows is still checked: a value it cannot use is dropped', () => {
  const raw = oldFile('state-0.1.23')
  const state = parseState({
    ...raw,
    workbenches: raw.workbenches.map((w: object) => ({ ...w, color: 'no-such-color', asleep: 'yes' })),
    settings: { ...raw.settings, theme: 'no-such-theme', terminalFontSize: 'big' },
  })!
  for (const w of state.workbenches) {
    assert.equal(w.color === ('no-such-color' as never), false)
    assert.equal('asleep' in w, false)
  }
  assert.equal(state.settings?.theme, undefined)
  assert.equal(state.settings?.terminalFontSize, undefined)
})

test('what a reader does with what it does not know is as STILL_DROPPED says', () => {
  const readers: [string, () => unknown][] = [
    ['a bot', () => parseBot(later(oldFile('bots-0.1.23').bots[0]))],
    ['a scheduled task', () => parseTask(later(oldFile('scheduled-tasks-0.1.23').tasks[0]))],
    ['a paired phone', () => parseMobileDevices([later(oldFile('mobile-devices-0.1.23')[0])], () => null)[0]],
    ['an item', () => parseItem(later({ n: 1, title: 'An item', state: 'planned', owner: 'person', createdAt: 1 }))],
  ]
  for (const [name, read] of readers) {
    const read1 = read()
    assert.ok(read1, `${name} is read`)
    const kept = keeps(read1)
    assert.equal(kept, !STILL_DROPPED.has(name), kept ? `${name} keeps it now: take it out of STILL_DROPPED` : `${name} drops it`)
  }
})

test('a paired phone this version cannot read is left out, and stops no other from being read', () => {
  const [phone] = oldFile('mobile-devices-0.1.23')
  const devices = parseMobileDevices([null, { id: 'p-later', fromLater: true }, later(phone)], () => null)
  assert.deepEqual(devices.map((d) => d.id), [phone.id])
  assert.ok(keeps(devices[0]))
})
