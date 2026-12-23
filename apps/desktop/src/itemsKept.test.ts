// The items keep what a newer version saved that this one does not know (docs/development.md,
// Saved data): an item's unknown keys, an item it cannot read, and the file's other keys are written
// back as they were, for going back to that version, and an item's number is never given again.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allItems, changeKeptItem, startItems } from './main/items.ts'

test('what a newer version saved of the items is written back as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  const file = join(dir, 'items.json')
  const known = { n: 1, title: 'Known', state: 'planned', owner: 'person', links: { sessions: [], urls: [] }, log: [], createdAt: 1, updatedAt: 1, fromLater: { a: 1 } }
  const ofLaterState = { n: 7, title: 'Later', state: 'on-hold', owner: 'person', createdAt: 2 }
  // One not read with the number of one read is not written back beside it.
  const sameNumber = { n: 1, title: 'Same', state: 'on-hold', owner: 'person', createdAt: 3 }
  writeFileSync(file, JSON.stringify({ lastN: 1, items: [known, ofLaterState, sameNumber], laterKey: true }))
  try {
    startItems(dir, () => false)
    assert.deepEqual(allItems().map((i) => i.n), [1])
    const added = changeKeptItem(0, { kind: 'add', title: 'New' }, 'person' as never)
    assert.equal(added.ok, true, JSON.stringify(added))
    const written = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(written.laterKey, true)
    assert.deepEqual(written.items.find((i: { n: number }) => i.n === 7), ofLaterState)
    assert.deepEqual(written.items.find((i: { n: number }) => i.n === 1).fromLater, { a: 1 })
    assert.equal(written.items.filter((i: { n: number }) => i.n === 1).length, 1)
    // The number of the one not read is not given again.
    assert.equal(allItems().some((i) => i.n === 7), false)
    assert.ok(allItems().every((i) => i.n !== 7) && Math.max(...allItems().map((i) => i.n)) > 7)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
