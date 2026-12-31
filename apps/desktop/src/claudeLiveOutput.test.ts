import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeTasks } from './main/claudeTasks.ts'

// Claude Code writes a command's output to claude/<16 hex digits>/<conversation>/tasks/<task>.output
// in the temporary folder: one of the check's own here.
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'live-output-')))
for (const name of ['TMP', 'TEMP', 'TMPDIR']) process.env[name] = temp
const MINE = '11111111-2222-4333-8444-555555555555'
const OTHER = '99999999-2222-4333-8444-555555555555'
const write = (folder: string, session: string, task: string, text: string) => {
  const dir = join(temp, 'claude', folder, session, 'tasks')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, task + '.output'), text)
  return join(dir, task + '.output')
}
const running = (toolUseId: string, id: string) => {
  const tasks = new ClaudeTasks(() => {}, () => {})
  tasks.setVendorSession(MINE)
  tasks.accept({ kind: 'task-foreground', id, toolUseId })
  return tasks
}

test.after(() => rmSync(temp, { recursive: true, force: true }))

test('a command the turn waits for shows what it wrote, from its own conversation only', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  write('0123456789abcdef', OTHER, 'b1', 'not this conversation')
  write('not-a-work-folder', MINE, 'b1', 'not where Claude Code writes')
  const tasks = running('toolu_1', 'b1')
  assert.equal(await tasks.foregroundOutput('toolu_1'), null)
  write('fedcba9876543210', MINE, 'b1', 'Compiling 1 of 3\n')
  // Not found, the folders are looked through again only after a while.
  t.mock.timers.tick(9_000)
  assert.equal(await tasks.foregroundOutput('toolu_1'), null)
  t.mock.timers.tick(1_000)
  assert.equal(await tasks.foregroundOutput('toolu_1'), 'Compiling 1 of 3\n')
  write('fedcba9876543210', MINE, 'b1', 'Compiling 1 of 3\nCompiling 2 of 3\n')
  assert.equal(await tasks.foregroundOutput('toolu_1'), 'Compiling 1 of 3\nCompiling 2 of 3\n')
  // Another call, or none of a task, has nothing.
  assert.equal(await tasks.foregroundOutput('toolu_2'), null)
})

test('found among many folders, however far down', async () => {
  const THIRD = '33333333-2222-4333-8444-555555555555'
  for (let i = 0; i < 400; i++) mkdirSync(join(temp, 'claude', i.toString(16).padStart(16, '0'), OTHER), { recursive: true })
  write('ffffffffffff0000', THIRD, 'b9', 'built')
  const tasks = new ClaudeTasks(() => {}, () => {})
  tasks.setVendorSession(THIRD)
  tasks.accept({ kind: 'task-foreground', id: 'b9', toolUseId: 'toolu_9' })
  assert.equal(await tasks.foregroundOutput('toolu_9'), 'built')
  // Its next command is found in the folder already found.
  write('ffffffffffff0000', THIRD, 'b10', 'tested')
  tasks.accept({ kind: 'task-foreground', id: 'b10', toolUseId: 'toolu_10' })
  assert.equal(await tasks.foregroundOutput('toolu_10'), 'tested')
})

test('only the end of a long output is read', async () => {
  write('fedcba9876543210', MINE, 'b2', 'first line\n' + 'x'.repeat(40_000) + '\nlast line')
  const output = await running('toolu_3', 'b2').foregroundOutput('toolu_3')
  assert.ok(output?.startsWith('…\n') && output.endsWith('last line') && !output.includes('first line') && output.length < 17_000)
})

test('once it ended, or moved to the background, nothing is read for its call', async () => {
  write('fedcba9876543210', MINE, 'b3', 'output')
  const tasks = running('toolu_4', 'b3')
  assert.equal(await tasks.foregroundOutput('toolu_4'), 'output')
  tasks.accept({ kind: 'task-ended', id: 'b3', status: 'completed' })
  assert.equal(await tasks.foregroundOutput('toolu_4'), null)
  const moved = running('toolu_5', 'b3')
  moved.accept({ kind: 'task-started', id: 'b3', task: 'shell', description: 'Build' })
  assert.equal(await moved.foregroundOutput('toolu_5'), null)
})

test('a task ID that could reach another folder is never looked for', async () => {
  write('fedcba9876543210', MINE, 'b4', 'output')
  assert.equal(await running('toolu_6', '../b4').foregroundOutput('toolu_6'), null)
  assert.equal(await running('toolu_7', 'tasks/b4').foregroundOutput('toolu_7'), null)
})

test('a link in the place of the file is not followed', async (t) => {
  const outside = join(temp, 'outside.txt')
  writeFileSync(outside, 'a file of somebody else')
  const dir = join(temp, 'claude', 'abcdefabcdefabcd', MINE, 'tasks')
  mkdirSync(dir, { recursive: true })
  try {
    symlinkSync(outside, join(dir, 'b5.output'))
  } catch {
    return t.skip('links cannot be made here')
  }
  assert.equal(await running('toolu_8', 'b5').foregroundOutput('toolu_8'), null)
})
