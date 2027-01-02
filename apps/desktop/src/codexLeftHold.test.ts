// A window closed while a Codex follow-up is edited in it: the queue stays held only when words were
// changed there, to be taken up by the next page that reads it (src/main/ipc/streamIpc.ts). Every
// module the IPC brings in is stood in for; what it asks of the Codex sessions is written down.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const asked: string[] = ((globalThis as { codexLeftHold?: string[] }).codexLeftHold = [])
const source = readFileSync(new URL('./main/ipc/streamIpc.ts', import.meta.url), 'utf8')
const standIns: Record<string, string> = { electron: 'export const BrowserWindow = {}, dialog = {}, shell = {}, app = {}, ipcMain = {}' }
for (const [, names, from] of source.matchAll(/^import \{ ([^}]+) \} from '(\.[^']+)'$/gm)) {
  const made = names!.split(', ').filter((n) => !n.startsWith('type ')).map((n) => n.split(' as ')[0]!).map((n) =>
    `export const ${n} = ${n === 'editCodexFollowUp' ? '(s, e) => (globalThis.codexLeftHold.push(JSON.stringify(e)), true)'
      : n === 'reportCodexFollowUps' ? '() => globalThis.codexLeftHold.push("read again")'
      : n === 'movingSessions' || n === 'unconfirmedCodex' ? 'new Set()' : '() => {}'}`)
  standIns[from!] = (standIns[from!] ?? '') + made.join('\n') + '\n'
}
loadAsBuilt(standIns)
const { registerStreamIpc } = await import('./main/ipc/streamIpc.ts')
const handlers = new Map<string, (...args: unknown[]) => unknown>()
registerStreamIpc({ handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn), on() {} } as never)
let session = 0
let id = ''
const edit = (page: EventEmitter, change: unknown) => handlers.get('codex:follow-up-edit')!({ sender: page }, id, change)
const HOLD = '{"kind":"hold","on":true}'
const LET_GO = '{"kind":"hold","on":false}'
const settle = () => new Promise((done) => setTimeout(done, 300))
const fresh = () => {
  asked.length = 0
  id = 'codex-' + ++session
}

for (const changed of [false, true]) test(`a window closed while a follow-up is edited there, ${changed ? 'with' : 'without'} words changed`, async () => {
  fresh()
  const page = new EventEmitter()
  edit(page, { kind: 'hold', on: true })
  edit(page, { kind: 'changed', on: true })
  // Changed and back again: nothing is left to take up.
  if (!changed) edit(page, { kind: 'changed', on: false })
  page.emit('destroyed')
  await settle()
  assert.deepEqual(asked, changed ? [HOLD, 'read again'] : [HOLD, LET_GO])
  // What is left held is let go once taken up.
  if (changed) {
    assert.equal(edit(new EventEmitter(), { kind: 'release-left' }), true)
    assert.equal(asked.at(-1), LET_GO)
  }
})

const twoWindows: [string, (a: EventEmitter, b: EventEmitter) => void][] = [
  ['A changes words, B only opens one and goes', (a, b) => { edit(a, { kind: 'hold', on: true }); edit(a, { kind: 'changed', on: true }); edit(b, { kind: 'hold', on: true }); b.emit('destroyed') }],
  ['B only opens one, A changes words after, B goes', (a, b) => { edit(a, { kind: 'hold', on: true }); edit(b, { kind: 'hold', on: true }); edit(a, { kind: 'changed', on: true }); b.emit('destroyed') }],
  ['B changes words, A changes words after, B goes', (a, b) => { edit(a, { kind: 'hold', on: true }); edit(b, { kind: 'hold', on: true }); edit(b, { kind: 'changed', on: true }); edit(a, { kind: 'changed', on: true }); b.emit('destroyed') }],
  ['A changes words, B opens one and cancels it', (a, b) => { edit(a, { kind: 'hold', on: true }); edit(a, { kind: 'changed', on: true }); edit(b, { kind: 'hold', on: true }); edit(b, { kind: 'hold', on: false }) }],
]
for (const [name, run] of twoWindows) test(`two windows editing the same queue, ${name}: it stays held while A edits`, async () => {
  fresh()
  const a = new EventEmitter()
  run(a, new EventEmitter())
  await settle()
  assert.equal(asked.includes(LET_GO), false, JSON.stringify(asked))
  // A saves or cancels its change: let go, unless words left by B wait to be taken up; the pages are then asked to
  // read the queue again, to let it go once they have.
  const left = asked.includes('read again')
  const before = asked.length
  edit(a, { kind: 'hold', on: false })
  await settle()
  assert.deepEqual(asked.slice(before), left ? ['read again'] : [LET_GO])
  if (left) {
    edit(new EventEmitter(), { kind: 'release-left' })
    assert.equal(asked.at(-1), LET_GO)
  }
})

test('two windows that only opened one and went let it go, once the last has gone', async () => {
  fresh()
  const a = new EventEmitter()
  const b = new EventEmitter()
  edit(a, { kind: 'hold', on: true })
  edit(b, { kind: 'hold', on: true })
  a.emit('destroyed')
  await settle()
  assert.equal(asked.includes(LET_GO), false)
  b.emit('destroyed')
  await settle()
  assert.equal(asked.at(-1), LET_GO)
})

test('told of a change by a window that holds nothing, it is refused', () => {
  fresh()
  edit(new EventEmitter(), { kind: 'hold', on: true })
  assert.equal(edit(new EventEmitter(), { kind: 'changed', on: true }), false)
})
