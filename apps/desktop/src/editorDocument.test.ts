import { test } from 'node:test'
import assert from 'node:assert/strict'

// The document's saves against a slow formatter, with a model and a disk of the test's own.
const disk = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: () => 'off', setItem: () => {}, removeItem: () => {} },
  window: {
    addEventListener: () => {},
    oyakata: {
      setFileEdits: () => {},
      readTextFile: async (path: string) => {
        const text = disk.get(path)!
        return { text: text.replace(/^\uFEFF/, ''), bom: text.startsWith('\uFEFF') }
      },
      writeTextFile: async (path: string, text: string, _expected: string | null, bom: boolean) => {
        disk.set(path, bom ? '\uFEFF' + text : text)
        return {}
      },
    },
  },
})
const { EditorDocument, hasFileEdits, pendingFileSaves, needsFileChoice, setEditorFormatter } = await import('./renderer/src/editorDocument.ts')

/** Enough of a text model: versions, the whole text, and replacing all of it. */
function model(text: string) {
  let value = text
  let version = 1
  const listeners: (() => void)[] = []
  const type = (next: string) => {
    value = next
    version++
    for (const listener of listeners) listener()
  }
  return {
    type,
    getValue: () => value,
    getVersionId: () => version,
    getAlternativeVersionId: () => version,
    getFullModelRange: () => ({ startColumn: 1, endColumn: value.length + 1 }),
    setEOL: () => {},
    getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
    pushStackElement: () => {},
    pushEditOperations: (_: unknown, edits: { range: { startColumn: number; endColumn: number }; text: string }[]) => {
      for (const e of edits) type(value.slice(0, e.range.startColumn - 1) + e.text + value.slice(e.range.endColumn - 1))
    },
    onDidChangeContent: (listener: () => void) => void listeners.push(listener),
    getLanguageId: () => 'typescript',
    isDisposed: () => false,
    dispose: () => {},
  }
}

/** A document on a file holding `a=1`, and a formatter that answers when told to. */
function open(path: string) {
  const text = model('a=1')
  const api = { editor: { createModel: () => text, EndOfLineSequence: {} }, Uri: { file: (p: string) => p } }
  disk.set(path, 'a=1')
  let answer = () => {}
  setEditorFormatter(() => new Promise((resolve) => {
    const before = text.getValue()
    answer = () => resolve([{ start: 0, end: before.length, text: before.replace('=', ' = ') }])
  }))
  const document = new EditorDocument(api as never, path, { text: 'a=1' } as never)
  const saved = async () => {
    await new Promise((r) => setImmediate(r))
    answer()
    await document.saving
    await new Promise((r) => setImmediate(r))
  }
  return { document, type: text.type, value: text.getValue, saved }
}

test('a save by hand writes the formatted text', async () => {
  const f = open('/w/one.ts')
  f.type('a=2')
  f.document.saveByHand()
  await f.saved()
  assert.equal(disk.get('/w/one.ts'), 'a = 2')
  assert.equal(f.document.dirty, false)
})

test('text typed while the formatter works is not saved by that press', async () => {
  const f = open('/w/two.ts')
  f.type('a=2')
  f.document.saveByHand()
  await new Promise((r) => setImmediate(r))
  f.type('a=3')
  await f.saved()
  assert.equal(disk.get('/w/two.ts'), 'a=2')
  assert.equal(f.value(), 'a=3')
  assert.equal(f.document.dirty, true)
  assert.equal(needsFileChoice('/w/two.ts'), true)
  f.document.abandon()
})

test('a file being formatted counts as being saved, so closing waits for it', async () => {
  const f = open('/w/three.ts')
  f.type('a=2')
  f.document.saveByHand()
  const waited = pendingFileSaves(['/w/three.ts'])
  assert.ok(waited)
  assert.equal(hasFileEdits(), true)
  // Leaving the editor meanwhile writes nothing over what is on its way.
  f.document.save()
  await f.saved()
  await waited
  assert.equal(disk.get('/w/three.ts'), 'a = 2')
  assert.equal(needsFileChoice('/w/three.ts'), false)
  assert.equal(pendingFileSaves(['/w/three.ts']), undefined)
})

test('an outside change taken in while the formatter works is not written over', async () => {
  const f = open('/w/four.ts')
  disk.set('/w/four.ts', 'a=9')
  // The folder's watcher reads the file, and the save is asked for before the text arrives.
  f.document.refresh()
  f.document.saveByHand()
  await f.saved()
  assert.equal(disk.get('/w/four.ts'), 'a=9')
  assert.equal(f.value(), 'a=9')
  assert.equal(f.document.dirty, false)
})

test('a clean document follows a byte order mark added on disk', async () => {
  const path = '/w/mark.ts'
  const f = open(path)
  disk.set(path, '\uFEFFa=1')
  f.document.refresh()
  await f.saved()
  f.type('a=2')
  f.document.save()
  await f.saved()
  assert.equal(disk.get(path), '\uFEFFa=2')
})

test('a byte order mark changed on disk leaves unsaved edits for a choice', async () => {
  const path = '/w/changed.ts'
  const f = open(path)
  f.type('a=2')
  disk.set(path, '\uFEFFa=1')
  f.document.refresh()
  await f.saved()
  assert.equal(f.document.problem, 'changed')
  assert.equal(f.value(), 'a=2')
  assert.equal(disk.get(path), '\uFEFFa=1')
  f.document.abandon()
})
