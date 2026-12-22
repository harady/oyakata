import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handOverBotConversation, placeSession, addStartedSession, archiveSession, botSendPermission, botSessionTest, sessionsInLayout, botWorkbenchIds, botWorkSessions, closeTab, createInitialState, newBot, panesOf, paneHolding, setPaneSession, showBotWork, tabsOf, updateLayout, clearSession, renameSession, withBotSettings, withBotWorkbench, type AppState, type Bot, type LayoutNode } from './index.ts'

const bot: Bot = newBot({ name: 'News', role: '', projects: [], vendor: 'claude', launch: { model: 'opus' } }, { id: 'bot_a1', folder: '/data/bots/news', workbenchId: 'wb_bot', homeSessionId: 's_home', now: 1 }, [])

function opened(state: AppState = createInitialState()): AppState {
  return withBotWorkbench(state, bot, 100)
}

test("a bot's workbench is made with its conversation alone, as a chat, and not switched to", () => {
  const start = createInitialState()
  const state = opened(start)
  assert.equal(state.activeWorkbenchId, start.activeWorkbenchId)
  const wb = state.workbenches.find((w) => w.id === 'wb_bot')
  assert.ok(wb)
  assert.equal(wb.name, 'News')
  assert.equal(wb.color, bot.color)
  assert.equal(paneHolding(wb.layout, 's_home')?.id, panesOf(wb.layout)[0]!.id)
  assert.equal(panesOf(wb.layout).length, 1)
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

test("a bot's work goes in a pane beside its conversation, and what that pane shows stays shown", () => {
  const state = opened()
  const first = addStartedSession(state, 's_home', { id: 's_w1', vendor: 'codex', cwd: '/code/app', now: 5, apart: true }).state
  let layout = first.workbenches.find((w) => w.id === 'wb_bot')!.layout
  assert.equal(panesOf(layout).length, 2)
  const [left, right] = panesOf(layout)
  assert.deepEqual(tabsOf(left!), ['s_home'])
  assert.deepEqual(tabsOf(right!), ['s_w1'])
  assert.equal(right!.sessionId, 's_w1')
  const second = addStartedSession(first, 's_home', { id: 's_w2', vendor: 'codex', cwd: '/code/app', now: 6, apart: true }).state
  layout = second.workbenches.find((w) => w.id === 'wb_bot')!.layout
  assert.equal(panesOf(layout).length, 2)
  assert.deepEqual(tabsOf(panesOf(layout)[1]!), ['s_w1', 's_w2'])
  assert.equal(panesOf(layout)[1]!.sessionId, 's_w1')
  assert.deepEqual(botWorkSessions(second, bot, 'linux').map((s) => s.id), ['s_w1', 's_w2'])
  // Not apart, it goes beside its caller as before.
  const beside = addStartedSession(state, 's_home', { id: 's_w3', vendor: 'codex', cwd: '/code/app', now: 7 }).state
  assert.deepEqual(tabsOf(panesOf(beside.workbenches.find((w) => w.id === 'wb_bot')!.layout)[0]!), ['s_home', 's_w3'])
})

const botLayout = (state: AppState): LayoutNode => state.workbenches.find((w) => w.id === 'wb_bot')!.layout
const closeTabOf = (state: AppState, id: string): AppState =>
  updateLayout(state, 'wb_bot', (l) => closeTab(l, paneHolding(l, id)!.id, id))

test("what a bot started stays listed under it with its tab closed, or opened elsewhere; not once put away", () => {
  let state = opened()
  // Started with no folder of its own, it works in the bot's: the projects' lists leave it to the bot.
  state = addStartedSession(state, 's_home', { id: 's_w1', vendor: 'codex', cwd: '/data/bots/news', now: 5, apart: true }).state
  state = addStartedSession(state, 's_home', { id: 's_w2', vendor: 'codex', cwd: '/code/app', now: 6, apart: true }).state
  state = closeTabOf(closeTabOf(state, 's_w1'), 's_w2')
  assert.deepEqual(sessionsInLayout(botLayout(state)), ['s_home'])
  assert.deepEqual(botWorkSessions(state, bot, 'linux').map((s) => s.id), ['s_w1', 's_w2'])
  // One started while its conversation was shown in another workbench is the bot's as well.
  const other = { ...state, workbenches: [...state.workbenches, { id: 'wb_x', name: 'X', layout: setPaneSession(botLayout(opened()), panesOf(botLayout(opened()))[0]!.id, 's_home') }], activeWorkbenchId: 'wb_x' }
  const elsewhere = addStartedSession(other, 's_home', { id: 's_w3', vendor: 'codex', cwd: '/code/app', now: 7, apart: true }).state
  assert.equal(paneHolding(botLayout(elsewhere), 's_w3'), null)
  assert.deepEqual(botWorkSessions(elsewhere, bot, 'linux').map((s) => s.id), ['s_w1', 's_w2', 's_w3'])
  assert.deepEqual(botWorkSessions(archiveSession(state, 's_w2'), bot, 'linux').map((s) => s.id), ['s_w1'])
})

test("opening a bot brings its conversation in front of what else its pane shows", () => {
  const state = opened()
  const pane = panesOf(botLayout(state))[0]!
  const covered = updateLayout(state, 'wb_bot', (l) => setPaneSession(l, pane.id, 's_other'))
  assert.equal(panesOf(botLayout(covered))[0]!.sessionId, 's_other')
  const back = withBotWorkbench(covered, bot)
  assert.equal(panesOf(botLayout(back))[0]!.sessionId, 's_home')
  assert.deepEqual(tabsOf(panesOf(botLayout(back))[0]!), ['s_home', 's_other'])
})

test("a conversation closed beside the bot's work comes back on its left, and more work joins that work", () => {
  let state = addStartedSession(opened(), 's_home', { id: 's_w1', vendor: 'codex', cwd: '/code/app', now: 5, apart: true }).state
  // Its tab closed as the page closes it, its pane goes too.
  state = closeTabOf(state, 's_home')
  assert.equal(panesOf(botLayout(state)).length, 1)
  state = withBotWorkbench(state, bot)
  let [left, right] = panesOf(botLayout(state))
  assert.deepEqual(tabsOf(left!), ['s_home'])
  assert.deepEqual(tabsOf(right!), ['s_w1'])
  state = addStartedSession(state, 's_home', { id: 's_w2', vendor: 'codex', cwd: '/code/app', now: 6, apart: true }).state
  ;[left, right] = panesOf(botLayout(state))
  assert.deepEqual(tabsOf(left!), ['s_home'])
  assert.deepEqual(tabsOf(right!), ['s_w1', 's_w2'])
  // Closed with nothing beside it, it comes back in the one pane left.
  const alone = withBotWorkbench(closeTabOf(opened(), 's_home'), bot)
  assert.equal(panesOf(botLayout(alone)).length, 1)
  assert.deepEqual(tabsOf(panesOf(botLayout(alone))[0]!), ['s_home'])
})

test("work picked under a bot's row is shown beside its conversation", () => {
  let state = addStartedSession(opened(), 's_home', { id: 's_w1', vendor: 'codex', cwd: '/code/app', now: 5, apart: true }).state
  state = addStartedSession(state, 's_home', { id: 's_w2', vendor: 'codex', cwd: '/code/app', now: 6, apart: true }).state
  state = closeTabOf(state, 's_w2')
  const shown = showBotWork(withBotWorkbench(state, bot), bot, 's_w2')
  const [left, right] = panesOf(botLayout(shown))
  assert.deepEqual(tabsOf(left!), ['s_home'])
  assert.deepEqual(tabsOf(right!), ['s_w1', 's_w2'])
  assert.equal(right!.sessionId, 's_w2')
  // With the work's pane closed, it splits one off again.
  const bare = closeTabOf(closeTabOf(state, 's_w1'), 's_home')
  const split = showBotWork(withBotWorkbench(bare, bot), bot, 's_w1')
  assert.deepEqual(panesOf(botLayout(split)).map(tabsOf), [['s_home'], ['s_w1']])
})

test("a bot renamed renames its workbench and its conversation, unless the person named that otherwise", () => {
  const state = opened()
  const renamed: Bot = { ...bot, name: 'Morning news', color: 'green' }
  const after = withBotSettings(state, bot, renamed, 300)
  const wb = after.workbenches.find((w) => w.id === 'wb_bot')
  assert.equal(wb?.name, 'Morning news')
  assert.equal(wb?.color, 'green')
  assert.equal(after.sessions.find((s) => s.id === 's_home')?.title, 'Morning news')
  const named = renameSession(state, 's_home', 'Talk', 200)
  assert.equal(withBotSettings(named, bot, renamed, 300).sessions.find((s) => s.id === 's_home')?.title, 'Talk')
  // Only its role changed: nothing else does.
  assert.deepEqual(withBotSettings(state, bot, { ...bot, role: 'Other' }, 300), state)
})

test('a message to a bot is held to what any of its conversations may do, whichever was named', () => {
  const as = (id: string, permission: string) => ({ id, vendor: 'claude' as const, cwd: '/data/bots/news', title: id, createdAt: 1, launch: { permission } })
  const refused = (home: string, work: string, settings: string, sender = 'auto') => {
    const state = { ...createInitialState(), sessions: [as('s_home', home), as('s_work', work)] }
    const its = { ...bot, workSessionId: 's_work', launch: { permission: settings } }
    return state.sessions.map((named) => botSendPermission(state, { ...as('s_sender', sender), chosenPermission: sender }, named, its, false, {}) !== null)
  }
  assert.deepEqual(refused('auto', 'auto', 'auto'), [false, false])
  assert.deepEqual(refused('manual', 'bypassPermissions', 'manual'), [true, true])
  assert.deepEqual(refused('bypassPermissions', 'manual', 'manual'), [true, true])
  // The work conversation a new day starts has the bot's settings as they are now.
  assert.deepEqual(refused('manual', 'manual', 'bypassPermissions'), [true, true])
  // One that may do as much, and one whose commands a person sees first.
  assert.deepEqual(refused('manual', 'bypassPermissions', 'bypassPermissions', 'bypassPermissions'), [false, false])
  assert.deepEqual(refused('manual', 'bypassPermissions', 'bypassPermissions', 'manual'), [false, false])
})

test("a new conversation of a bot takes the place of the old one in the other workbenches that showed it", () => {
  const start = opened(createInitialState())
  const other = start.workbenches.find((w) => w.id !== 'wb_bot')!
  const shown = updateLayout(start, other.id, (l) => placeSession(l, 's_home'))
  assert.ok(paneHolding(shown.workbenches.find((w) => w.id === other.id)!.layout, 's_home'))
  const next = { ...bot, homeSessionId: 's_new' }
  const made = withBotWorkbench(shown, next, 300)
  const handed = handOverBotConversation(made, 's_home', next, 300)
  const there = handed.workbenches.find((w) => w.id === other.id)!
  assert.equal(paneHolding(there.layout, 's_home'), null)
  assert.ok(paneHolding(there.layout, 's_new'))
  // Its own workbench is left to be made again by opening it.
  assert.equal(handed.workbenches.find((w) => w.id === 'wb_bot')!.layout, made.workbenches.find((w) => w.id === 'wb_bot')!.layout)
})

test("the hand-over also makes the new conversation when this window has not got it (the bot's workbench is open in another window)", () => {
  const start = opened(createInitialState())
  const other = start.workbenches.find((w) => w.id !== 'wb_bot')!
  const shown = updateLayout(start, other.id, (l) => placeSession(l, 's_home'))
  const next = { ...bot, homeSessionId: 's_new' }
  assert.equal(shown.sessions.some((s) => s.id === 's_new'), false)
  const handed = handOverBotConversation(shown, 's_home', next, 300)
  assert.ok(handed.sessions.some((s) => s.id === 's_new'))
  assert.ok(paneHolding(handed.workbenches.find((w) => w.id === other.id)!.layout, 's_new'))
  assert.equal(paneHolding(handed.workbenches.find((w) => w.id === other.id)!.layout, 's_home'), null)
})
