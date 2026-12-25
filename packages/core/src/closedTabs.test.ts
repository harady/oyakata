import assert from 'node:assert/strict'
import test from 'node:test'
import { CLOSED_TABS_MAX, closedTabs, rememberClosedTabs, stillClosedTabs } from './closedTabs.ts'
import { webTabId } from './browserPages.ts'

const page = (id: string, url: string) => ({ id, url })

test('the tabs that went from the layouts are the closed ones, with the address of a page', () => {
  const pages = [page('a', 'https://a.example/'), page('b', 'about:blank'), page('c', '')]
  const before = ['s1', 'file:/x/y.ts', webTabId('a'), webTabId('b'), webTabId('c'), 's2']
  assert.deepEqual(closedTabs(before, ['s2'], pages), [
    { id: 's1' },
    { id: 'file:/x/y.ts' },
    { id: webTabId('a'), url: 'https://a.example/' },
  ])
  assert.deepEqual(closedTabs(undefined, ['s2'], pages), [])
  assert.deepEqual(closedTabs(['s1'], ['s1', 's2'], pages), [])
})

test('a closed page keeps the profile it was in, to open again in it', () => {
  const pages = [{ ...page('a', 'https://a.example/'), profile: 'work1' }]
  assert.deepEqual(closedTabs([webTabId('a')], [], pages), [{ id: webTabId('a'), url: 'https://a.example/', profile: 'work1' }])
})

test('closing the same address in two profiles lets both tabs reopen, newest first', () => {
  const url = 'https://x.example/'
  const pages = [page('a', url), { ...page('b', url), profile: 'work1' }]
  const ids = pages.map((p) => webTabId(p.id))
  const first = closedTabs(ids, ids.slice(1), pages)
  const last = closedTabs(ids.slice(1), [], pages)
  const history = rememberClosedTabs(first, last)
  assert.deepEqual(history.pop(), { id: ids[1], url, profile: 'work1' })
  assert.deepEqual(history.pop(), { id: ids[0], url })
  assert.deepEqual(rememberClosedTabs([], closedTabs(ids, [], pages)), [...first, ...last])
  const again = { id: webTabId('c'), url, profile: 'work1' }
  assert.deepEqual(rememberClosedTabs([...first, ...last], [again]), [...first, again])
})

test('a tab moved between panes is not a closed one (it is still in the layouts)', () => {
  assert.deepEqual(closedTabs(['s1', 's2'], ['s2', 's1'], []), [])
})

test('a tab that is open again, as with its workbench brought back, is no closed one', () => {
  const list = [{ id: 's1' }, { id: webTabId('a'), url: 'https://a.example/' }, { id: 'file:/x/y.ts' }]
  assert.deepEqual(stillClosedTabs(list, [webTabId('a'), 's2', 'file:/x/y.ts']), [{ id: 's1' }])
  assert.deepEqual(stillClosedTabs(list, []), list)
})

test('the closed tabs are kept once each, the newest last, at most the limit', () => {
  const a = { id: 'a' }
  const b = { id: 'b' }
  assert.deepEqual(rememberClosedTabs([a, b], [a]), [b, a])
  assert.deepEqual(rememberClosedTabs([a], [b, b]), [a, b])
  const w1 = { id: webTabId('1'), url: 'https://x.example/' }
  const w2 = { id: webTabId('2'), url: 'https://x.example/' }
  assert.deepEqual(rememberClosedTabs([w1], [w2]), [w2])
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}` }))
  assert.equal(rememberClosedTabs([], many).length, CLOSED_TABS_MAX)
  assert.equal(rememberClosedTabs([], many).at(-1)?.id, 's29')
})
