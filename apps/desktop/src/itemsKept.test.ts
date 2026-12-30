// The items keep what a newer version saved that this one does not know (docs/development.md,
// Saved data): an item's unknown keys, an item it cannot read, and the file's other keys are written
// back as they were, for going back to that version, and an item's number is never given again.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextItemNumber } from '@oyakata/core'
import { allItems, answerKeptItem, changeKeptItem, changeSavedItem, onItemsChanged, startItems } from './main/items.ts'
import { tryWaiting, writeDone } from './main/fileInPlace.ts'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ './appState': 'export const appState = () => null', './bots': 'export const listBots = () => []; export const botOfSession = () => null' })
const { itemCommand } = await import('./main/cliItems.ts')

test('an interrupted restore leaves the next start a way to find the items and their numbers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  const file = join(dir, 'items.json')
  try {
    startItems(dir, () => false)
    const add = (title: string) => changeSavedItem(0, { kind: 'add', title }, 'person')
    assert.ok(add('First').ok)
    assert.ok(add('Second').ok)
    const before = readFileSync(file + '.bak', 'utf8')
    writeFileSync(file, '{"items":[')
    // Stop the restore after keeping the damaged file, before the replacement is written.
    mkdirSync(file + '.tmp')
    startItems(dir, () => false)
    assert.equal(readFileSync(file + '.unreadable', 'utf8'), '{"items":[')
    assert.equal(readFileSync(file + '.bak', 'utf8'), before)
    rmSync(file + '.tmp', { recursive: true })
    startItems(dir, () => false)
    assert.deepEqual(allItems().map((i) => [i.n, i.title]), [[1, 'First']])
    assert.equal(readFileSync(file + '.bak', 'utf8'), before)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a full disk during recovery does not block later edits or replace the good backup with damage', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  const file = join(dir, 'items.json')
  const add = (title: string) => changeSavedItem(0, { kind: 'add', title }, 'person')
  const open = fs.openSync
  let full = false
  const mock = t.mock.method(fs, 'openSync', (path: string, flags: string, mode?: number) => {
    if (full && path === file + '.tmp') throw Object.assign(new Error('full'), { code: 'ENOSPC' })
    return open(path, flags, mode)
  })
  syncBuiltinESMExports()
  try {
    startItems(dir, () => false)
    assert.ok(add('First').ok)
    assert.ok(add('Second').ok)
    const before = readFileSync(file + '.bak', 'utf8')
    writeFileSync(file, '{')
    full = true
    startItems(dir, () => false)
    assert.deepEqual(allItems().map((i) => i.title), ['First'])
    full = false
    assert.ok(add('Third').ok)
    assert.equal(readFileSync(file + '.bak', 'utf8'), before)
    const saved = readFileSync(file, 'utf8')
    assert.ok(add('Fourth').ok)
    assert.equal(readFileSync(file + '.bak', 'utf8'), saved)
    startItems(dir, () => false)
    assert.deepEqual(allItems().map((i) => i.title), ['First', 'Third', 'Fourth'])
    assert.equal(readFileSync(file + '.unreadable', 'utf8'), '{')
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
    writeDone(file)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an answer and a command wait for a successful save, and a refused edit stays refused when space returns', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  const file = join(dir, 'items.json')
  const actor = { session: 's1' }
  const add = () => itemCommand('s1', { kind: 'item', action: 'change', n: 0, change: { kind: 'add', title: 'Next' } })
  startItems(dir, () => false)
  assert.ok(add().ok)
  assert.ok(changeKeptItem(1, { kind: 'ask', question: 'Go?', choices: ['Yes', 'Wait'] }, actor).ok)
  const at = allItems()[0]!.ask!.at
  let heard = 0
  const off = onItemsChanged(() => heard++)
  let code = 'EACCES'
  const open = fs.openSync
  const mock = t.mock.method(fs, 'openSync', (path: string, flags: string, mode?: number) => {
    if (code && path === file + '.tmp') throw Object.assign(new Error(code), { code })
    return open(path, flags, mode)
  })
  syncBuiltinESMExports()
  try {
    assert.deepEqual(answerKeptItem(1, { choice: 0 }, at), { ok: false, error: 'It could not be saved.' })
    assert.equal(add().ok, false)
    code = 'ENOSPC'
    assert.equal(changeSavedItem(0, { kind: 'add', title: 'Rejected' }, 'person').ok, false)
    code = ''
    tryWaiting()
    assert.equal(heard, 0)
    assert.equal(allItems().length, 1)
    assert.equal(allItems()[0]!.ask?.at, at)
    startItems(dir, () => false)
    assert.equal(allItems().length, 1)
    assert.ok(answerKeptItem(1, { choice: 0 }, at).ok)
    assert.ok(add().ok)
    startItems(dir, () => false)
    assert.equal(allItems()[0]!.answer?.text, 'Yes')
    assert.deepEqual(allItems().map((i) => i.n), [1, 2])
  } finally {
    off()
    mock.mock.restore()
    syncBuiltinESMExports()
    writeDone(file)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('large lists reserve every number without exceeding the function argument limit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  try {
    const count = 150_000
    const items = Array.from({ length: count }, (_, i) => ({ n: count - i }))
    assert.equal(nextItemNumber(items), count + 1)
    assert.equal(nextItemNumber(items, count + 5), count + 6)
    // Only the first item is readable. The others still have their numbers reserved.
    const known = { n: 1, title: 'Known', owner: 'person', state: 'planned', createdAt: 1 }
    writeFileSync(join(dir, 'items.json'), JSON.stringify({ items: [known, ...items.slice(0, -1)] }))
    startItems(dir, () => false)
    assert.equal(allItems().length, 1)
    assert.ok(changeKeptItem(0, { kind: 'add', title: 'New' }, 'person').ok)
    assert.ok(allItems().some((item) => item.n === count + 1))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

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

test('an item the person adds takes the next number, never one given before, and is not there when it could not be saved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-items-'))
  const file = join(dir, 'items.json')
  writeFileSync(file, JSON.stringify({ lastN: 4, items: [] }))
  try {
    startItems(dir, () => false)
    const added = changeSavedItem(0, { kind: 'add', title: 'Mine' }, 'person')
    assert.equal(added.ok && added.item.n, 5)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).lastN, 5)
    // In the way of the file being put in place: every save of it fails.
    rmSync(file)
    mkdirSync(join(file, 'in-the-way'), { recursive: true })
    assert.deepEqual(changeSavedItem(0, { kind: 'add', title: 'Lost' }, 'person'), { ok: false, error: 'It could not be saved.' })
    assert.deepEqual(allItems().map((i) => i.title), ['Mine'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
