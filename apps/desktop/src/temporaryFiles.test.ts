// What the app puts in the folder for temporary files: in a folder of its own that only the person
// can open, and gone once it is done with.

import { strict as assert } from 'node:assert'
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const temp = mkdtempSync(join(tmpdir(), 'oyakata-temporary-files-'))
after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }))
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = temp

const seen = globalThis as unknown as { answers: number[]; opened: string[]; ran: (line: string) => number }
loadAsBuilt({
  electron: "export const app = { getPath: () => '.' }; export const dialog = { showMessageBox: async () => ({ response: globalThis.answers.shift() }), showSaveDialog: async () => ({ canceled: true }) }",
  './about': 'export const aboutFacts = () => ({})',
  './agentCheck': 'export const agentVersion = async () => null',
  './appLog': "export const logsFolder = () => 'none'",
  './outsideApp': 'export const openLocalPath = async (path) => { globalThis.opened.push(path) }',
  './appState': 'export const savedSettings = () => ({})',
  './hiddenRun': 'export const canStart = () => true; export const runHidden = (line) => ({ onData() {}, onErrorData() {}, kill() {}, onExit(told) { setTimeout(() => told(globalThis.ran(line))) } })',
})
const { saveDiagnosticBundle } = await import('./main/diagnostics.ts')
const { askAgentOnce } = await import('./main/draftAgent.ts')

const removed = process.platform === 'linux'
const mode = (path: string) => statSync(path).mode & 0o777
const gone = async (path: string) => {
  for (let i = 0; i < 50 && existsSync(path); i++) await wait(100)
  return !existsSync(path)
}

test('the files of the diagnostic bundle shown to be read are only for the person', async () => {
  // View files, twice, then Cancel.
  const inside: { names: string[]; modes: number[] }[] = []
  seen.opened = { push: (path: string) => inside.push({ names: readdirSync(path), modes: [path, ...readdirSync(path).map((name) => join(path, name))].map(mode) }) } as unknown as string[]
  seen.answers = [1, 1, 2]
  await saveDiagnosticBundle({} as never, { state: { sessions: [], workbenches: [], settings: {} } as never, statusOf: () => undefined }, false, false)
  assert.deepEqual(inside.map((one) => one.names), [['about.txt'], ['about.txt']])
  if (process.platform !== 'win32') assert.deepEqual(inside[0]!.modes, [0o700, 0o600])
  assert.equal(readdirSync(temp).filter((name) => name.startsWith('oyakata-diagnostics-')).length, removed ? 0 : 1)
})

test('the answer an agent writes to a file is in a folder only the person can open', async () => {
  let file = ''
  seen.ran = (line) => {
    file = /--output-last-message "([^"]+)"/.exec(line)![1]!
    writeFileSync(file, 'A draft')
    if (process.platform !== 'win32') assert.equal(mode(dirname(file)), 0o700)
    return 0
  }
  assert.deepEqual(await askAgentOnce('codex', 'Write', temp, { command: 'codex', env: {} }), { ok: true, text: 'A draft' })
  assert.notEqual(dirname(file), temp)
  assert(await gone(dirname(file)), 'the folder of the answer stays')
})

test('an agent that answers by its output is given no folder', async () => {
  const before = readdirSync(temp)
  seen.ran = () => 0
  assert.equal((await askAgentOnce('claude', 'Write', temp, { command: 'claude', env: {} })).ok, false)
  assert.deepEqual(readdirSync(temp), before)
})
