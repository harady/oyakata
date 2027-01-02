// A window closed while a Codex follow-up is edited in it: the queue stays held only when words were
// changed there, to be taken up by the next page that reads it (src/main/ipc/streamIpc.ts). Every
// module the IPC brings in is stood in for; what it asks of the Codex sessions is written down.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const asked = ((globalThis as { codexLeftHold?: string[] }).codexLeftHold = [])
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
const edit = (page: EventEmitter, change: unknown) => handlers.get('codex:follow-up-edit')!({ sender: page }, 's', change)

for (const changed of [false, true]) test(`a window closed while a follow-up is edited there, ${changed ? 'with' : 'without'} words changed`, async () => {
  asked.length = 0
  const page = new EventEmitter()
  edit(page, { kind: 'hold', on: true })
  if (changed) {
    edit(page, { kind: 'changed', on: true })
  } else {
    // Changed and back again: nothing is left to take up.
    edit(page, { kind: 'changed', on: true })
    edit(page, { kind: 'changed', on: false })
  }
  page.emit('destroyed')
  await new Promise((done) => setTimeout(done, 300))
  assert.deepEqual(asked, changed ? ['{"kind":"hold","on":true}', 'read again'] : ['{"kind":"hold","on":true}', '{"kind":"hold","on":false}'])
  // What is left held is let go once taken up.
  if (changed) assert.equal(edit(new EventEmitter(), { kind: 'release-left' }), true)
})

test('told of a change with no follow-up held, it is refused', () => {
  asked.length = 0
  assert.equal(edit(new EventEmitter(), { kind: 'changed', on: true }), false)
})
