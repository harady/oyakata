import { test } from 'node:test'
import assert from 'node:assert/strict'

// The document's saves against a slow formatter, with a model and a disk of the test's own.
const disk = new Map<string, string>()
let editedPaths: string[] = []
/** A file on another machine: not reached, or cut off once what was asked is done. */
let away: 'apart' | 'cut' | null = null
Object.assign(globalThis, {
  localStorage: { getItem: () => 'off', setItem: () => {}, removeItem: () => {} },
  window: {
    addEventListener: () => {},
    oyakata: {
      setFileEdits: (_dirty: boolean, _saving: boolean, paths: string[]) => { editedPaths = paths },
      readTextFile: async (path: string) => {
        if (away) return { error: 'apart' }
        if (!disk.has(path)) return { error: 'unreadable' }
        const text = disk.get(path)!
        return { text: text.replace(/^\uFEFF/, ''), bom: text.startsWith('\uFEFF') }
      },
      writeTextFile: async (path: string, text: string, expected: string | null, bom: boolean) => {
        if (away === 'apart') return { error: 'apart' }
        if (!disk.has(path)) return { error: 'missing' }
        if (away && disk.get(path) !== expected) return { error: 'changed' }
        disk.set(path, bom ? '\uFEFF' + text : text)
        return away ? { error: 'apart' } : {}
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

test('reports each unsaved path even while another file stays dirty', async () => {
  const a = open('/w/a.ts')
  const b = open('/w/b.ts')
  a.type('a=2')
  b.type('b=2')
  assert.deepEqual(editedPaths, ['/w/a.ts', '/w/b.ts'])
  b.document.saveByHand()
  await b.saved()
  assert.deepEqual(editedPaths, ['/w/a.ts'])
  a.document.saveByHand()
  await a.saved()
  assert.deepEqual(editedPaths, [])
})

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

const settled = async (f: ReturnType<typeof open>) => {
  await f.document.saving
  await new Promise((r) => setTimeout(r, 5))
}

test('edits of a file on a machine that is not reached are kept, and are no longer held back once it is', async () => {
  const f = open('/w/far-one.txt')
  f.type('a=2')
  away = 'apart'
  f.document.save()
  await settled(f)
  assert.equal(f.document.problem, 'apart')
  assert.equal(needsFileChoice('/w/far-one.txt'), true)
  away = null
  f.document.refresh()
  await settled(f)
  assert.equal(f.document.problem, null)
  assert.equal(f.document.dirty, true)
  assert.equal(f.value(), 'a=2')
  f.document.save()
  await settled(f)
  assert.equal(disk.get('/w/far-one.txt'), 'a=2')
  assert.equal(f.document.dirty, false)
})

test('a save cut off after it was written is not taken for a change by someone else', async () => {
  const f = open('/w/far-two.txt')
  f.type('a=2')
  away = 'cut'
  f.document.save()
  await settled(f)
  assert.equal(disk.get('/w/far-two.txt'), 'a=2')
  assert.equal(f.document.problem, 'apart')
  away = null
  f.document.refresh()
  await settled(f)
  assert.equal(f.document.problem, null)
  assert.equal(f.document.dirty, false)
})

test('nor is it with more typed since, whether the folder is looked at first or the save is asked for', async () => {
  for (const [path, look] of [['/w/far-three.txt', true], ['/w/far-four.txt', false]] as const) {
    const f = open(path)
    f.type('a=2')
    away = 'cut'
    f.document.save()
    await settled(f)
    f.type('a=3')
    away = null
    if (look) f.document.refresh()
    f.document.save()
    await settled(f)
    f.document.save()
    await settled(f)
    assert.equal(disk.get(path), 'a=3')
    assert.equal(f.document.problem, null)
    assert.equal(f.document.dirty, false)
  }
})

test('one changed there while it was not reached waits for the person', async () => {
  const f = open('/w/far-five.txt')
  f.type('a=2')
  away = 'apart'
  f.document.save()
  await settled(f)
  away = null
  disk.set('/w/far-five.txt', 'a=9')
  f.document.refresh()
  await settled(f)
  assert.equal(f.document.problem, 'changed')
  assert.equal(disk.get('/w/far-five.txt'), 'a=9')
  assert.equal(f.value(), 'a=2')
  f.document.abandon()
})

test('one deleted there while it was not reached is said to be gone, once a save finds it so', async () => {
  const f = open('/w/far-six.txt')
  f.type('a=2')
  away = 'apart'
  f.document.save()
  await settled(f)
  away = null
  disk.delete('/w/far-six.txt')
  f.document.refresh()
  await settled(f)
  assert.equal(f.document.problem, null)
  assert.equal(f.document.dirty, true)
  f.document.save()
  await settled(f)
  assert.equal(f.document.problem, 'missing')
  assert.equal(f.value(), 'a=2')
  assert.equal(disk.has('/w/far-six.txt'), false)
  f.document.abandon()
})
