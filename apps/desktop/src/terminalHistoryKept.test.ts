// What was printed before a new start stays kept: when the terminal is drawn again from what the
// session host has (the process now running only), and when the saved file cannot be read at first.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-kept-'))
const ids = ['s_again', 's_restart', 's_taken', 's_busy', 's_busy_again', 's_narrow', 's_far', 's_far_restart', 's_far_busy', 's_cut']
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
loadAsBuilt({
  electron: `export const app = { getPath: () => ${JSON.stringify(dir)} }`,
  './appState': `const sessions = ${JSON.stringify(ids.map((id) => ({ id })))}; export const sessionById = (id) => sessions.find((s) => s.id === id), savedSettings = () => ({}), stateNamingSessions = () => ({ sessions })`,
  './mainContext': 'export const terminalSizes = (globalThis.oyakataTestSizes = new Map())',
})
const { takeTerminalHistory, noteTerminalOutput, noteTerminalStarted, noteTerminalTakenUp, saveTerminalHistoryNow } = await import('./main/terminalHistory.ts')

const folder = join(dir, 'terminal-history')
mkdirSync(folder)
const fileOf = (id: string): string => join(folder, `${id}.json`)
const save = (id: string, text: string): void => writeFileSync(fileOf(id), JSON.stringify({ text, savedAt: 1 }))
const saved = (id: string): string => {
  saveTerminalHistoryNow()
  return (JSON.parse(readFileSync(fileOf(id), 'utf8')) as { text: string }).text
}
const times = (text: string, part: string): number => text.split(part).length - 1

test('drawing again keeps what was before, once, however often', async () => {
  save('s_again', 'before-restart\r\n')
  await takeTerminalHistory('s_again', 24)
  noteTerminalOutput('s_again', 'after-restart\r\n', false)
  for (let n = 0; n < 3; n++) {
    const earlier = noteTerminalOutput('s_again', 'after-restart\r\n', true)
    assert.equal(earlier?.text, 'before-restart\r\n')
    assert.equal(earlier?.savedAt, 1)
  }
  const text = saved('s_again')
  assert.equal(times(text, 'before-restart'), 1)
  assert.equal(times(text, 'after-restart'), 1)
})

test('what was before is drawn again at the size it was printed at', async () => {
  const sizes = (globalThis as unknown as { oyakataTestSizes: Map<string, { cols: number; rows: number }> }).oyakataTestSizes
  writeFileSync(fileOf('s_narrow'), JSON.stringify({ text: 'wide\r\n', size: { cols: 120, rows: 30 }, savedAt: 1 }))
  await takeTerminalHistory('s_narrow', 24)
  sizes.set('s_narrow', { cols: 50, rows: 24 })
  noteTerminalOutput('s_narrow', 'narrow\r\n', false)
  assert.deepEqual(noteTerminalOutput('s_narrow', 'narrow\r\n', true)?.size, { cols: 120, rows: 30 })
})

// Starting again cleared the screen: drawing again does not bring it back.
test('drawing again after a new process keeps what the one before printed, without drawing it', () => {
  noteTerminalOutput('s_restart', 'first-process\r\n', false)
  noteTerminalStarted('s_restart')
  noteTerminalOutput('s_restart', 'second-process\r\n', false)
  assert.equal(noteTerminalOutput('s_restart', 'second-process\r\n', true), undefined)
  const text = saved('s_restart')
  assert.equal(times(text, 'first-process'), 1)
  assert.equal(times(text, 'second-process'), 1)
})

test('a terminal taken up again keeps what was before the process it runs', async () => {
  save('s_taken', 'before-restart\r\n')
  await takeTerminalHistory('s_taken', 24)
  noteTerminalOutput('s_taken', 'still-running\r\n', false)
  const file = saved('s_taken')
  // A new run of the app has nothing in memory: the module is loaded anew.
  const path = './main/terminalHistory.ts?anew'
  const anew = (await import(path)) as typeof import('./main/terminalHistory.ts')
  writeFileSync(fileOf('s_taken'), JSON.stringify({ text: file, savedAt: 2 }))
  const earlier = anew.noteTerminalOutput('s_taken', 'still-running\r\n', true)
  assert.equal(earlier?.text, 'before-restart\r\n')
  assert.equal(earlier?.savedAt, undefined)
  anew.saveTerminalHistoryNow()
  const text = (JSON.parse(readFileSync(fileOf('s_taken'), 'utf8')) as { text: string }).text
  assert.equal(times(text, 'before-restart'), 1)
  assert.equal(times(text, 'still-running'), 1)
})

// A folder where the file is read as one that cannot be read now.
test('a file that cannot be read is not written over, and is kept once it can be', async () => {
  mkdirSync(fileOf('s_busy'))
  assert.equal(await takeTerminalHistory('s_busy', 24), null)
  noteTerminalOutput('s_busy', 'after-restart\r\n', false)
  saveTerminalHistoryNow()
  rmdirSync(fileOf('s_busy'))
  save('s_busy', 'before-restart\r\n')
  const text = saved('s_busy')
  assert.equal(times(text, 'before-restart'), 1)
  assert.equal(times(text, 'after-restart'), 1)
  assert.ok(text.indexOf('before-restart') < text.indexOf('after-restart'))
})

test('a file read late is what drawing again shows above', async () => {
  mkdirSync(fileOf('s_busy_again'))
  await takeTerminalHistory('s_busy_again', 24)
  noteTerminalOutput('s_busy_again', 'after-restart\r\n', false)
  rmdirSync(fileOf('s_busy_again'))
  save('s_busy_again', 'before-restart\r\n')
  assert.equal(noteTerminalOutput('s_busy_again', 'after-restart\r\n', true)?.text, 'before-restart\r\n')
  assert.equal(times(saved('s_busy_again'), 'before-restart'), 1)
})

// A session of another machine: its pane asks for the file before it is known to run on there.
const reopen = async (id: string, run: number, output: string): Promise<{ text: string; earlier?: string }> => {
  const path = `./main/terminalHistory.ts?${id}-${run}`
  const anew = (await import(path)) as typeof import('./main/terminalHistory.ts')
  await anew.takeTerminalHistory(id, 24)
  anew.noteTerminalTakenUp(id)
  const earlier = anew.noteTerminalOutput(id, output, true)
  anew.saveTerminalHistoryNow()
  return { text: (JSON.parse(readFileSync(fileOf(id), 'utf8')) as { text: string }).text, earlier: earlier?.text }
}

test('a terminal found running on another machine is kept once, however often the app is opened', async () => {
  save('s_far', 'still-running\r\n')
  for (let run = 0; run < 3; run++) {
    const { text, earlier } = await reopen('s_far', run, 'still-running\r\n')
    // Said as nothing, not left out: the page drew the whole file before it knew.
    assert.equal(earlier, '')
    assert.equal(times(text, 'still-running'), 1)
  }
})

test('what was before the process found running on another machine stays, once', async () => {
  save('s_far_restart', 'before-restart\r\n')
  await takeTerminalHistory('s_far_restart', 24)
  noteTerminalOutput('s_far_restart', 'still-running\r\n', false)
  saved('s_far_restart')
  for (let run = 0; run < 3; run++) {
    const { text, earlier } = await reopen('s_far_restart', run, 'still-running\r\n')
    assert.equal(earlier, 'before-restart\r\n')
    assert.equal(times(text, 'before-restart'), 1)
    assert.equal(times(text, 'still-running'), 1)
  }
})

test('one taken up before the new process printed anything keeps what the one before printed', () => {
  noteTerminalOutput('s_cut', 'first-process\r\n', false)
  noteTerminalStarted('s_cut')
  noteTerminalTakenUp('s_cut')
  noteTerminalOutput('s_cut', 'second-process\r\n', true)
  const text = saved('s_cut')
  assert.equal(times(text, 'first-process'), 1)
  assert.equal(times(text, 'second-process'), 1)
})

test('a file read late for one found running gives only what was before', async () => {
  mkdirSync(fileOf('s_far_busy'))
  await takeTerminalHistory('s_far_busy', 24)
  noteTerminalTakenUp('s_far_busy')
  rmdirSync(fileOf('s_far_busy'))
  save('s_far_busy', 'still-running\r\n')
  noteTerminalOutput('s_far_busy', 'still-running\r\n', true)
  assert.equal(times(saved('s_far_busy'), 'still-running'), 1)
})
