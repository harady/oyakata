import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountMark, agentsFound, createInitialState, handOffAccount, handOffOffers, handOffSession, handOffTargets, rememberAccount, setVendorAccounts, type AppState, type Session, type VendorUsage } from './index.ts'

test('a conversation is offered to the other agents known well', () => {
  const ids = handOffTargets('claude').map((v) => v.id)
  assert.ok(ids.includes('codex'))
  assert.ok(!ids.includes('claude') && !ids.includes('shell'))
})

test('an agent is there when the program its command starts is', () => {
  assert.deepEqual(agentsFound([['codex', ' codex --fast'], ['grok', 'grok']], ['codex']), ['codex'])
  assert.deepEqual(agentsFound([['codex', '']], ['codex']), [])
})

test('each is offered with its usage, and one at its limit is not to be chosen', () => {
  const now = 1_000_000
  const read = (vendor: 'codex' | 'grok', usedPercent: number, account?: string): VendorUsage => ({ vendor, state: 'ok', readAt: now, windows: [{ label: 'Week', usedPercent, resetsAt: now + 1000 }], ...(account ? { account } : {}) })
  const usage = [read('codex', 5, '/home/me/work'), read('codex', 33.6), read('grok', 100)]
  const state = createInitialState()
  const here = { cwd: '/home/me/app' }
  assert.deepEqual(handOffOffers(['codex', 'grok', 'antigravity'], usage, state, here, now), [
    { vendor: 'codex', used: { label: 'Week', percent: 34 } },
    { vendor: 'grok', used: { label: 'Week', percent: 100 }, full: true },
    { vendor: 'antigravity' },
  ])
  assert.deepEqual(handOffOffers(['grok'], usage, state, { cwd: 'ssh://box/srv/app' }, now), [{ vendor: 'grok' }], 'the sign-in of another machine may be another')
})

test('an agent with more than one account takes over with the one a new session in the folder is offered, and it is said', () => {
  const now = 1_000_000
  const work = { name: 'Work', folder: '/home/me/work' }
  const read = (usedPercent: number, account?: string): VendorUsage => ({ vendor: 'codex', state: 'ok', readAt: now, windows: [{ label: 'Week', usedPercent, resetsAt: now + 1000 }], ...(account ? { account } : {}) })
  const usage = [read(5), read(100, work.folder)]
  const session = (id: string, cwd: string): Session => ({ id, vendor: 'claude', cwd, title: id, createdAt: 1, vendorSessionId: '11111111-1111-4111-8111-111111111111' })
  const app = session('app', '/home/me/app')
  const other = session('other', '/home/me/other')
  const far = session('far', 'ssh://box/srv/app')
  const start: AppState = { ...setVendorAccounts(createInitialState(), 'codex', [work]), sessions: [app, other, far] }
  const taken = (state: AppState, of: Session, account?: null) => handOffSession(state, of.id, 'codex', 'new', account)?.session.account
  assert.deepEqual(handOffOffers(['codex', 'grok'], usage, start, app, now), [{ vendor: 'codex', account: {}, used: { label: 'Week', percent: 5 } }, { vendor: 'grok' }])
  assert.equal(taken(start, app), undefined)
  const state = rememberAccount(rememberAccount(start, 'codex', work, app.cwd), 'codex', undefined, other.cwd)
  assert.deepEqual(handOffOffers(['codex'], usage, state, app, now), [{ vendor: 'codex', account: { mark: accountMark(work), name: 'Work' }, used: { label: 'Week', percent: 100 }, full: true }])
  assert.deepEqual(taken(state, app), work)
  assert.equal(taken(state, app, null), undefined, 'the one shown is the one used')
  assert.equal(taken(state, other), undefined)
  // None chosen in the project: the last one chosen, as on the New session page.
  assert.deepEqual(handOffAccount(rememberAccount(start, 'codex', work, '/home/me/elsewhere'), app, 'codex'), { account: work, several: true })
  // Another machine has its own.
  assert.deepEqual(handOffAccount(state, far, 'codex'), { several: false })
  assert.equal(taken(state, far), undefined)
})
