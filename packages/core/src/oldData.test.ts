// The files that earlier versions wrote (made by the real builds of 0.0.60, 0.0.70, 0.0.81, 0.1.4,
// 0.1.13 and 0.1.23 in a throwaway data folder, with the folder paths made plain and a phone's
// token hash replaced) still read in full with this version: the sessions, the workbenches with
// their layouts, the settings, the scheduled tasks, the bots and the paired phones. A new version
// that cannot read what an old one wrote would look like data that was lost. Items need a running
// agent to be made, so none are kept here.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBot, parseMobileDevices, parseState, parseTask, type Session } from './index.ts'

const read = (version: string): Record<string, any> =>
  JSON.parse(readFileSync(new URL(`./oldData/state-${version}.json`, import.meta.url), 'utf8'))

const STATE_VERSIONS = ['0.0.60', '0.0.70', '0.0.81', '0.1.4', '0.1.13', '0.1.23']
for (const version of STATE_VERSIONS) {
  test(`the state of ${version} reads in full`, () => {
    const raw = read(version)
    const state = parseState(raw)
    assert.ok(state, 'the state is read')
    // A page still being set up (a draft) is not kept across a restart; everything else is.
    const kept = raw.sessions.filter((s: { draft?: true }) => !s.draft)
    assert.equal(kept.length, 3)
    assert.deepEqual(
      state.sessions.map((s) => s.id),
      kept.map((s: { id: string }) => s.id),
    )
    for (const s of kept) {
      const id: string = s.id
      const now: Session | undefined = state.sessions.find((x) => x.id === id)
      assert.equal(now?.title, s.title)
      assert.equal(now?.vendor, s.vendor)
      assert.equal(now?.cwd, s.cwd)
      assert.equal(now?.vendorSessionId, s.vendorSessionId)
      assert.deepEqual(now?.launch, s.launch)
      assert.equal(now?.chatOnly, s.chatOnly)
    }
    assert.deepEqual(
      state.workbenches.map((w) => [w.id, w.name]),
      raw.workbenches.map((w: { id: string; name: string }) => [w.id, w.name]),
    )
    const second = state.workbenches.find((w) => w.id === 'wb-second')
    assert.deepEqual(second?.layout, raw.workbenches.find((w: { id: string }) => w.id === 'wb-second').layout)
    assert.equal(state.activeWorkbenchId, raw.activeWorkbenchId)
    assert.equal(state.settings?.theme, 'dark')
    assert.equal(state.settings?.terminalFontSize, 17)
    assert.equal(state.settings?.terminalCursor, 'bar')
    assert.deepEqual(state.settings?.commands, { claude: 'claude' })
  })
}

const readFile = (kind: string, version: string): any =>
  JSON.parse(readFileSync(new URL(`./oldData/${kind}-${version}.json`, import.meta.url), 'utf8'))

for (const version of STATE_VERSIONS) {
  test(`the scheduled tasks of ${version} read in full`, () => {
    const raw = readFile('scheduled-tasks', version)
    assert.equal(raw.tasks.length, 2)
    const tasks = raw.tasks.map((t: unknown) => parseTask(t))
    assert.ok(tasks.every((t: unknown) => t !== null), 'every task is read')
    for (const [i, t] of tasks.entries()) {
      const was = raw.tasks[i]
      assert.equal(t.id, was.id)
      assert.equal(t.name, was.name)
      assert.equal(t.enabled, was.enabled)
      assert.deepEqual(t.schedule, was.schedule)
      assert.equal(t.vendor, was.vendor)
      assert.equal(t.cwd, was.cwd)
      assert.equal(t.prompt, was.prompt)
      assert.equal(t.createdAt, was.createdAt)
      assert.equal(t.worktree, was.worktree)
      assert.equal(t.background, was.background)
      assert.deepEqual(t.launch, was.launch)
    }
  })
}

test('a scheduled task given to a bot keeps its bot and drops what a bot cannot use', () => {
  const task = parseTask({ id: 'a1', name: 'Morning', schedule: { kind: 'daily', hour: 9, minute: 30 }, vendor: 'claude', cwd: '/data/x', prompt: 'hello', botId: 'bot-1', worktree: true, reuseSession: true, launch: { model: 'm' }, createdAt: 1 })
  assert.ok(task)
  assert.equal(task.botId, 'bot-1')
  assert.equal(task.worktree, undefined)
  assert.equal(task.reuseSession, undefined)
  assert.equal(task.launch, undefined)
})

for (const version of ['0.1.13', '0.1.23']) {
  test(`the bots of ${version} read in full`, () => {
    const raw = readFile('bots', version)
    assert.equal(raw.bots.length, 1)
    const bot = parseBot(raw.bots[0])
    assert.ok(bot, 'the bot is read')
    for (const key of ['id', 'name', 'color', 'role', 'folder', 'vendor', 'workbenchId', 'homeSessionId', 'createdAt']) assert.equal((bot as any)[key], raw.bots[0][key], key)
    assert.deepEqual(bot.projects, raw.bots[0].projects)
    assert.deepEqual(bot.limits, raw.bots[0].limits)
  })
}

for (const version of ['0.1.4', '0.1.13', '0.1.23']) {
  test(`the phones paired with ${version} are read in full`, () => {
    const raw = readFile('mobile-devices', version)
    const devices = parseMobileDevices(raw, () => null)
    assert.equal(devices.length, 1)
    assert.deepEqual(devices[0], raw[0])
  })
}
