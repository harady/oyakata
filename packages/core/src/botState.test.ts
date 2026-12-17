import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addStartedSession, archiveSession, botSessionTest, botWorkbenchIds, botWorkSessions, createInitialState, newBot, panesOf, paneHolding, tabsOf, updateLayout, clearSession, withBotWorkbench, type AppState, type Bot } from './index.ts'

const bot: Bot = newBot({ name: 'News', role: '', projects: [], vendor: 'claude', launch: { model: 'opus' } }, { id: 'bot_a1', folder: '/data/bots/news', workbenchId: 'wb_bot', homeSessionId: 's_home', now: 1 }, [])

function opened(state: AppState = createInitialState()): AppState {
  return withBotWorkbench(state, bot, 100)
}

test("a bot's workbench is made with its conversation in the first pane, as a chat, and not switched to", () => {
  const start = createInitialState()
  const state = opened(start)
  assert.equal(state.activeWorkbenchId, start.activeWorkbenchId)
  const wb = state.workbenches.find((w) => w.id === 'wb_bot')
  assert.ok(wb)
  assert.equal(wb.name, 'News')
  assert.equal(wb.color, bot.color)
  assert.equal(paneHolding(wb.layout, 's_home')?.id, panesOf(wb.layout)[0]!.id)
  assert.equal(panesOf(wb.layout).length, 2)
  const home = state.sessions.find((s) => s.id === 's_home')
  assert.ok(home)
  assert.equal(home.cwd, '/data/bots/news')
  assert.equal(home.title, 'News')
  assert.equal(home.titleSince, 100)
  assert.equal(home.view, 'chat')
  assert.equal(home.chatOnly, true)
  assert.deepEqual(home.launch, { model: 'opus' })
  // Opened again, nothing changes.
  assert.deepEqual(withBotWorkbench(state, bot, 200), state)
})

test("what the person closed or put away of a bot comes back when it is opened", () => {
  const state = opened()
  const closed = updateLayout(state, 'wb_bot', (l) => clearSession(l, 's_home'))
  assert.equal(paneHolding(closed.workbenches.find((w) => w.id === 'wb_bot')!.layout, 's_home'), null)
  const back = withBotWorkbench(closed, bot)
  const layout = back.workbenches.find((w) => w.id === 'wb_bot')!.layout
  assert.equal(tabsOf(panesOf(layout)[0]!)[0], 's_home')

  const archived = archiveSession(state, 's_home')
  const unarchived = withBotWorkbench(archived, bot)
  assert.equal(unarchived.sessions.find((s) => s.id === 's_home')?.archived, undefined)
  assert.ok(paneHolding(unarchived.workbenches.find((w) => w.id === 'wb_bot')!.layout, 's_home'))

  const removed = { ...state, workbenches: state.workbenches.filter((w) => w.id !== 'wb_bot'), sessions: state.sessions.filter((s) => s.id !== 's_home') }
  const remade = withBotWorkbench(removed, { ...bot, name: 'News desk' })
  assert.equal(remade.workbenches.find((w) => w.id === 'wb_bot')?.name, 'News desk')
  assert.equal(remade.sessions.find((s) => s.id === 's_home')?.title, 'News desk')
})

test("the bots' conversations and their folders are theirs; the sessions they start elsewhere are listed as any", () => {
  const isBots = botSessionTest([bot], 'linux')
  assert.equal(isBots({ id: 's_home', cwd: '/elsewhere' }), true)
  assert.equal(isBots({ id: 's_old', cwd: '/data/bots/news' }), true)
  assert.equal(isBots({ id: 's_work', cwd: '/code/app' }), false)
  assert.equal(botSessionTest([], 'linux')({ id: 's_home', cwd: '/data/bots/news' }), false)
  assert.deepEqual([...botWorkbenchIds([bot])], ['wb_bot'])
})

test("a bot's work goes in the pane beside its conversation, and what that pane shows stays shown", () => {
  const state = opened()
  const first = addStartedSession(state, 's_home', { id: 's_w1', vendor: 'codex', cwd: '/code/app', now: 5, apart: true }).state
  let layout = first.workbenches.find((w) => w.id === 'wb_bot')!.layout
  const [left, right] = panesOf(layout)
  assert.deepEqual(tabsOf(left!), ['s_home'])
  assert.deepEqual(tabsOf(right!), ['s_w1'])
  assert.equal(right!.sessionId, 's_w1')
  const second = addStartedSession(first, 's_home', { id: 's_w2', vendor: 'codex', cwd: '/code/app', now: 6, apart: true }).state
  layout = second.workbenches.find((w) => w.id === 'wb_bot')!.layout
  assert.deepEqual(tabsOf(panesOf(layout)[1]!), ['s_w1', 's_w2'])
  assert.equal(panesOf(layout)[1]!.sessionId, 's_w1')
  assert.deepEqual(botWorkSessions(second, bot).map((s) => s.id), ['s_w1', 's_w2'])
  // Not apart, it goes beside its caller as before.
  const beside = addStartedSession(state, 's_home', { id: 's_w3', vendor: 'codex', cwd: '/code/app', now: 7 }).state
  assert.deepEqual(tabsOf(panesOf(beside.workbenches.find((w) => w.id === 'wb_bot')!.layout)[0]!), ['s_home', 's_w3'])
})
