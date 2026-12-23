import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  closedTabs,
  computerTooMany,
  createInitialState,
  forgetOtherComputer,
  openComputerPage,
  OTHER_COMPUTERS_MAX,
  otherComputerOrigin,
  panesOf,
  parseState,
  readComputerLink,
  relayInviteUrl,
  setBrowserPage,
  setBrowserPageProfile,
  setPaneSession,
  updateLayout,
  webTabId,
} from './index.ts'

const HOME = 'https_desk.example.ts.net_443'
const key = Buffer.alloc(32, 7).toString('base64url')

test('a pairing link says which computer it leads to', () => {
  assert.deepEqual(readComputerLink('  https://desk.example.ts.net/#pair=abc-1_2 '), { id: HOME, origin: 'https://desk.example.ts.net', link: 'https://desk.example.ts.net/#pair=abc-1_2' })
  assert.equal(readComputerLink('https://desk.example.ts.net:8443/#pair=a')?.origin, 'https://desk.example.ts.net:8443')
  assert.equal(readComputerLink('http://127.0.0.1:4100/#pair=a')?.origin, 'http://127.0.0.1:4100')
  const invite = { relay: 'https://relay.example.com', key, code: 'c1' }
  const one = readComputerLink(relayInviteUrl({ ...invite, pcId: 'A'.repeat(22) }))
  const other = readComputerLink(relayInviteUrl({ ...invite, pcId: 'B'.repeat(22) }))
  assert.equal(one?.origin, 'https://relay.example.com')
  assert.notEqual(one?.id, other?.id, 'two computers behind one relay are kept apart')
})

test('anything else is refused', () => {
  for (const link of [
    '', 'desk', 'https://desk.example.ts.net/', 'http://desk.example.ts.net/#pair=a', 'https://desk.example.ts.net/#pair=', 'https://desk.example.ts.net/#pair=a&x=1',
    'https://desk.example.ts.net/other#pair=a', 'https://desk.example.ts.net/?q=1#pair=a', 'https://desk.example.ts.net@evil.example/#pair=a', 'file:///c:/x#pair=a',
    'javascript:alert(1)#pair=a', relayInviteUrl({ relay: 'https://relay.example.com', key, pcId: 'A'.repeat(22) }),
  ]) assert.equal(readComputerLink(link), null, link)
  for (const id of ['', 'http_desk.example_80', 'https_desk.example_99999', 'https_desk/x_443', 'ftp_desk_21', 7]) assert.equal(otherComputerOrigin(id), null, String(id))
})

const opened = () => {
  const first = createInitialState()
  const r = openComputerPage(first, HOME, 'w1')!
  const wb = r.state.workbenches[0]!
  const pane = panesOf(wb.layout)[0]!.id
  return updateLayout(r.state, wb.id, (l) => setPaneSession(l, pane, webTabId('w1')))
}

test('its tab stays at its address, and takes its name from the page', () => {
  let state = opened()
  state = setBrowserPage(state, 'w1', { url: 'https://desk.example.ts.net/#pair=secret' })
  state = setBrowserPage(state, 'w1', { url: 'https://elsewhere.example/', title: 'Oyakata' })
  state = setBrowserPageProfile(state, 'w1', 'abc')
  assert.deepEqual(state.browserPages, [{ id: 'w1', url: 'https://desk.example.ts.net/', title: 'desk.example.ts.net', computer: HOME }])
  state = setBrowserPage(state, 'w1', { title: 'Study' })
  assert.equal(state.browserPages?.[0]?.title, 'Study')
  assert.deepEqual(state.settings?.otherComputers, [{ id: HOME, name: 'Study' }])
  const again = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(again.browserPages, state.browserPages)
  assert.deepEqual(again.settings?.otherComputers, state.settings?.otherComputers)
  // The saved address of a computer's page is not believed: it is made from its ID.
  const changed = JSON.parse(JSON.stringify(state))
  changed.browserPages[0].url = 'https://elsewhere.example/'
  assert.equal(parseState(changed)?.browserPages?.[0]?.url, 'https://desk.example.ts.net/')
})

test('closed, it is opened again as that computer; forgotten, its tab goes too', () => {
  const state = opened()
  assert.deepEqual(closedTabs([webTabId('w1')], [], state.browserPages), [{ id: webTabId('w1'), url: 'https://desk.example.ts.net/', computer: HOME }])
  const gone = forgetOtherComputer(state, HOME)
  assert.equal(gone.browserPages, undefined)
  assert.equal(gone.settings?.otherComputers, undefined)
  assert.equal(JSON.stringify(gone.workbenches).includes('web:'), false)
})

test('past the most kept, the one opened longest ago with no tab is to be forgotten, and stays until it is', () => {
  let state = opened()
  const at = (i: number) => `https_desk${i}.example_443`
  for (let i = 1; i < OTHER_COMPUTERS_MAX; i++) state = { ...openComputerPage(state, at(i), `w_${i}`)!.state, browserPages: state.browserPages }
  assert.equal(computerTooMany(state), undefined, 'a full list is not too long')
  state = { ...openComputerPage(state, at(99), 'w_99')!.state, browserPages: state.browserPages }
  assert.equal(state.settings?.otherComputers?.length, OTHER_COMPUTERS_MAX + 1)
  assert.equal(computerTooMany(state), at(1), 'the one before it has a tab')
  // Its key could not be removed: a restart does not lose it from the list.
  assert.equal(parseState(JSON.parse(JSON.stringify(state)))?.settings?.otherComputers?.length, OTHER_COMPUTERS_MAX + 1)
  assert.equal(computerTooMany(forgetOtherComputer(state, at(1))), undefined)
})
