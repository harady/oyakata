// Past conversations as a phone is given them and goes on with them: what of a record it is told, that
// one conversation is never in two sessions, and that nothing changes when something is in the way.

import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { createInitialState, type AppState, type PastConversation, type Session } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const world = {
  list: [] as PastConversation[], more: false, matches: [] as { file: string; snippet: string }[], stopped: undefined as string | undefined, complete: true,
  missing: false, trusted: true, gone: false, elsewhere: false, searched: [] as string[], agents: 0, bots: [] as { folder: string }[],
}
;(globalThis as { world?: unknown }).world = world
loadAsBuilt({
  '../shared/api': 'export const HISTORY_MAX = 5000',
  './acpHistory': 'export const askAgentConversations = async () => { globalThis.world.agents++; return false }',
  './bots': 'export const listBots = () => globalThis.world.bots',
  './claudeOpenElsewhere': 'export const claudeOpenElsewhere = async () => globalThis.world.elsewhere',
  './conversationGone': 'export const conversationGone = async () => globalThis.world.gone',
  './folderTrust': 'export const folderTrusted = async () => globalThis.world.trusted',
  './worktrees': 'export const missingFolders = async (f) => globalThis.world.missing ? f : []; export const worktreeOf = async () => null',
  './history': `
    const w = globalThis.world
    export const listPastConversations = async (limit) => ({ conversations: w.list.slice(0, limit), more: w.more || w.list.length > limit })
    export const searchPastConversations = async (word) => { w.searched.push(word); return { matches: w.matches, complete: w.complete, ...(w.stopped ? { stopped: w.stopped } : {}) } }
    export const pastConversationDetails = async () => ({ firstPrompt: 'First', turns: [{ who: 'agent', text: 'Done' }], folderThere: !w.missing, messageCount: 2 })`,
})
const { phoneHistory, phonePastDetails, phoneResume } = await import('./main/phoneHistory.ts')

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
const past = (n: number, more: Partial<PastConversation> = {}): PastConversation => ({ vendor: 'claude', id: id(n), file: `/home/me/.claude/${n}.jsonl`, cwd: '/work/shop', title: `Talk ${n}`, firstPrompt: '', createdAt: 1, updatedAt: 1000 - n, ...more })
let state: AppState
const parts = (more: object = {}) => ({
  state: () => state, listed: () => true, there: async () => null as string | null, stillPaired: () => true,
  change: (change: (s: AppState) => AppState) => { state = change(state) }, ...more,
})
const session = (n: number, more: Partial<Session> = {}): Session => ({ id: `s_${n}`, vendor: 'claude', cwd: '/work/shop', title: `Talk ${n}`, createdAt: 1, vendorSessionId: id(n), ...more })
beforeEach(() => {
  state = createInitialState()
  Object.assign(world, { list: [past(1), past(2)], more: false, matches: [], stopped: undefined, complete: true, missing: false, trusted: true, gone: false, elsewhere: false, searched: [], agents: 0, bots: [] })
})

test('the list has no path of a record, names what is open, and keeps scheduled runs apart', async () => {
  world.list = [past(1, { scheduledTask: 'Nightly' }), past(2, { parent: id(3) }), past(3)]
  state = { ...state, sessions: [session(3)] }
  const got = await phoneHistory({ word: '', limit: 32 }, () => state)
  assert.deepEqual(got.rows.map((r) => [r.title, r.depth, r.task, r.open]), [['Talk 3', undefined, undefined, true], ['Talk 2', 1, undefined, undefined], ['Talk 1', undefined, 'Nightly', undefined]])
  assert.ok(!JSON.stringify(got).includes('/'), 'no path')
  assert.equal(world.agents, 0)
})

test('one is listed under the name its session was given, but not under the name a bot starts all of its with', async () => {
  world.bots = [{ folder: '/work/helper' }]
  world.list = [past(1), past(2), past(3)]
  const ofBot = { cwd: '/work/helper', title: 'Helper', createdAt: 5, archived: true as const }
  state = { ...state, sessions: [session(1, { title: 'Prices', titleSince: 9 }), session(2, { ...ofBot, titleSince: 5 }), session(3, { ...ofBot, title: 'Tidying', titleSince: 9 })] }
  assert.deepEqual((await phoneHistory({ word: '', limit: 32 }, () => state)).rows.map((r) => r.title), ['Prices', 'Talk 2', 'Tidying'])
})

test('a word is looked for in titles at once, and in the text only when asked', async () => {
  world.matches = [{ file: past(2).file, snippet: '…the price table…' }]
  assert.deepEqual((await phoneHistory({ word: 'price', limit: 32 }, () => state)).rows, [])
  assert.deepEqual(world.searched, [])
  Object.assign(world, { complete: false, stopped: 'time' })
  const got = await phoneHistory({ word: 'price', limit: 32, text: true }, () => state)
  assert.deepEqual(got.rows.map((r) => [r.title, r.snippet]), [['Talk 2', '…the price table…']])
  assert.deepEqual(got.stopped, { why: 'time', found: 1 })
  world.stopped = undefined
  assert.equal((await phoneHistory({ word: 'price', limit: 32, text: true }, () => state)).stopped?.why, 'other', 'cut short by another search is told too')
})

test('pressed twice, one session goes on with it', async () => {
  const [a, b] = await Promise.all([phoneResume('claude', id(1), parts()), phoneResume('claude', id(1), parts())])
  assert.ok(a.ok && b.ok && a.sessionId === b.sessionId)
  assert.equal(state.sessions.filter((s) => s.vendorSessionId === id(1)).length, 1)
})

test('one that is open is shown, whatever else is in the way; one put away is brought back', async () => {
  world.trusted = false
  state = { ...state, sessions: [session(1)] }
  assert.deepEqual(await phoneResume('claude', id(1), parts()), { ok: true, sessionId: 's_1' })
  world.trusted = true
  state = { ...state, sessions: [session(1, { archived: true })] }
  assert.deepEqual(await phoneResume('claude', id(1), parts()), { ok: true, sessionId: 's_1' })
  assert.ok(!state.sessions[0]!.archived && state.sessions.length === 1)
})

test('one put away and removed while its folder is looked at: the folder of the record is looked at too', async () => {
  const put = { ...state, sessions: [session(1, { archived: true, cwd: '/work/elsewhere' })] }
  let looks = 0
  const bare = state
  // There at the first look, gone after it.
  const r = await phoneResume('claude', id(1), parts({ state: () => (looks++ ? state : put), stillPaired: () => { world.trusted = false; return true } }))
  assert.ok(!r.ok && /not trusted/.test(r.error), JSON.stringify(r))
  assert.equal(state, bare)
})

test('with something in the way it says what, and changes nothing', async () => {
  const before = state
  const stopped = async (change: Partial<typeof world>, said: RegExp, more = {}) => {
    const was = { ...world }
    Object.assign(world, change)
    const r = await phoneResume('claude', id(1), parts(more))
    Object.assign(world, was)
    assert.ok(!r.ok && said.test(r.error), JSON.stringify(r))
    assert.equal(state, before)
  }
  await stopped({ trusted: false }, /not trusted/)
  await stopped({ missing: true }, /folder is not there/)
  await stopped({ gone: true }, /not there any more/)
  await stopped({ list: [] }, /not there any more/)
  await stopped({ elsewhere: true }, /open/)
  await stopped({}, /not paired/, { stillPaired: () => false })
})

test('one on another machine is not started when the machine cannot be reached, and is said to be there', async () => {
  const far = { id: `far:claude:${id(5)}`, vendor: 'claude' as const, conversation: id(5), cwd: 'ssh://build/work/shop', title: 'Far', createdAt: 1, updatedAt: 2 }
  state = { ...state, farConversations: [far] }
  const row = (await phoneHistory({ word: '', limit: 32 }, () => state)).rows.find((r) => r.id === id(5))
  assert.equal(row?.machine, 'build')
  assert.deepEqual(await phonePastDetails(state, 'claude', id(5)), { folder: '/work/shop', kept: 'machine' })
  assert.deepEqual(await phoneResume('claude', id(5), parts({ there: async () => 'Could not connect to {machine}.' })), { ok: false, error: 'Could not connect to {machine}.', machine: 'build' })
  assert.equal(state.sessions.length, 0)
  assert.ok((await phoneResume('claude', id(5), parts())).ok)
  assert.equal(state.farConversations, undefined)
})

test('one of an agent whose chat a phone cannot read is listed, and says so', async () => {
  world.list = [past(1, { vendor: 'grok' })]
  assert.match((await phonePastDetails(state, 'grok', id(1)))?.not ?? '', /on your computer/)
  assert.ok(!(await phoneResume('grok', id(1), parts())).ok)
  assert.equal(state.sessions.length, 0)
})
