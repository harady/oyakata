import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COMPUTER_LIST_MAX,
  computerChatOpen,
  computerListRows,
  computerListAsk,
  computerListText,
  COMPUTER_LIST_TEXT_MAX,
  readComputerListText,
  readComputerList,
  addWorkbench,
  closedTabs,
  computerMayComeBack,
  computerPagesKept,
  computerRetryDelay,
  computerTooMany,
  createInitialState,
  forgetOtherComputer,
  openComputerPage,
  OTHER_COMPUTERS_MAX,
  otherComputerHost,
  otherComputerOrigin,
  otherComputerTitle,
  panesOf,
  parseState,
  phoneTurns,
  readComputerLink,
  readOtherComputerTitle,
  relayInviteUrl,
  setBrowserPage,
  setBrowserPageProfile,
  setPaneSession,
  updateLayout,
  webTabId,
  type MobileSession,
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

test('a page is loaded again by itself only while its own computer is not there', () => {
  const id = 'https_desk.example.ts.net_443'
  const home = 'https://desk.example.ts.net/'
  for (const error of [-7, -102, -105, -106, -118]) assert.equal(computerMayComeBack(id, home, { error }), true, String(error))
  assert.equal(computerMayComeBack(id, `${home}#pair=abc`, { error: -102 }), true)
  // Given up on, held back, a certificate that is not right, too many redirects.
  for (const error of [-3, -20, -107, -200, -201, -202, -310]) assert.equal(computerMayComeBack(id, home, { error }), false, String(error))
  for (const status of [502, 503, 504]) assert.equal(computerMayComeBack(id, home, { status }), true, String(status))
  for (const status of [0, 200, 401, 403, 404, 500]) assert.equal(computerMayComeBack(id, home, { status }), false, String(status))
  for (const url of ['https://elsewhere.example/', 'http://desk.example.ts.net/', 'https://desk.example.ts.net:8443/', 'about:blank', '']) assert.equal(computerMayComeBack(id, url, { error: -102 }), false, url)
})

test('it waits longer after each try, and longer yet out of sight', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 50].map((n) => computerRetryDelay(n, true)), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000])
  assert.deepEqual([0, 1, 5, 50].map((n) => computerRetryDelay(n, false)), [15_000, 30_000, 300_000, 300_000])
})

test('a page that did not load does not take the name away', () => {
  const state = opened()
  const page = state.browserPages![0]!
  const named = setBrowserPage(state, page.id, { title: 'Desk' })
  const host = otherComputerHost(page.computer!)
  for (const title of [host, host.split(':')[0]!, `https://${host}/`, '']) assert.equal(setBrowserPage(named, page.id, { title }).browserPages![0]!.title, 'Desk', title)
})

test('the title says how many wait there, and its name is kept without them', () => {
  for (const counts of [{ needsApproval: 0, waiting: 0 }, { needsApproval: 2, waiting: 0 }, { needsApproval: 0, waiting: 13 }, { needsApproval: 1, waiting: 4 }]) {
    assert.deepEqual(readOtherComputerTitle(otherComputerTitle('Desk (2)', counts)), { name: 'Desk (2)', ...counts })
  }
  assert.equal(otherComputerTitle('Desk', { needsApproval: 1, waiting: 4 }), '(!1 ✓4) Desk')
  for (const name of ['Desk', '(home) Desk', '() Desk', '( ) Desk', '(3) Desk', '']) assert.deepEqual(readOtherComputerTitle(name), { name, needsApproval: 0, waiting: 0 })
  const state = opened()
  const named = setBrowserPage(state, state.browserPages![0]!.id, { title: '(!1) Desk' })
  assert.equal(named.browserPages![0]!.title, 'Desk')
  assert.equal(named.settings?.otherComputers?.[0]?.name, 'Desk')
})

test('a computer in a tab is kept loaded by one window, also while another workbench is shown', () => {
  const state = opened()
  const at = state.activeWorkbenchId
  const page = state.browserPages!.map((p) => p.id)
  const kept = (s: typeof state, ...elsewhere: string[]) => computerPagesKept(s, new Set(elsewhere)).map((p) => p.id)
  assert.deepEqual(kept(state), page)
  const other = addWorkbench(state, 'Other')
  const next = other.workbenches.find((w) => w.id !== at)!.id
  const moved = { ...other, activeWorkbenchId: next }
  assert.deepEqual(kept(moved), page, 'no window shows its workbench: the only one keeps it')
  assert.deepEqual(kept(moved, at), [], 'the window that shows it keeps it')
  assert.deepEqual(kept({ ...moved, workbenches: moved.workbenches.map((w) => (w.id === at ? { ...w, asleep: true } : w)) }), [], 'not one put to sleep')
  const third = addWorkbench(moved, 'Third')
  const last = third.workbenches.find((w) => w.id !== at && w.id !== next)!.id
  assert.deepEqual([kept({ ...third, activeWorkbenchId: next }, last), kept({ ...third, activeWorkbenchId: last }, next)].filter((k) => k.length).length, 1, 'of two windows, one')
  assert.deepEqual(kept({ ...moved, browserPages: [] }), [])
})

test('a list another computer tells is taken as rows only', () => {
  const row = { id: 's_1', title: 'Fix the login', projectName: 'api', vendor: 'claude', status: 'needs-approval', unread: false, since: 1700000000000 }
  assert.deepEqual(readComputerList({ rev: 'ab12:3', live: true, sessions: [row] }), { rev: 'ab12:3', live: true, sessions: [row] })
  // What a row does not show is not kept, nor are sessions that are not one.
  const listed = readComputerList({ rev: 'ab12:3', live: false, sessions: [{ ...row, folder: 'C:/work', vendorSessionId: 'x' }, null, 'text', { ...row, id: '../x' }, { ...row, vendor: 'Bad Agent' }, row] })!
  assert.deepEqual(listed.sessions, [row], 'once each, with only its own fields')
  assert.equal(listed.live, false)
  for (const wrong of [null, 'list', [], { rev: 'x', live: true, sessions: [] }, { rev: 'ab:1', live: 'yes', sessions: [] }, { rev: 'ab:1', live: true, sessions: {} }]) assert.equal(readComputerList(wrong), null, JSON.stringify(wrong))
})

test('the names of a listed session are one line that shows all it holds', () => {
  const read = (title: unknown, extra: Record<string, unknown> = {}) => readComputerList({ rev: 'a:1', live: true, sessions: [{ id: 's', title, vendor: 'codex', unread: true, since: 5, ...extra }] })!.sessions[0]
  assert.equal(read('one\ntwo\r\nthree\u2028four')!.title, 'one two three four')
  assert.equal(read('safe\u202Egnp.exe')!.title, 'safegnp.exe', 'nothing turns the writing direction')
  assert.equal(read('a\u200Bb\u2800c')!.title, 'abc')
  assert.equal(read('\u200B \u2800')!.title, '', 'one with no name to show is kept, to be shown by its agent')
  assert.equal(read(42)!.title, '')
  assert.equal([...read('あ'.repeat(500))!.title].length, 200)
  assert.equal(read('x', { projectName: '\u200B' })!.projectName, undefined)
  assert.equal(read('x', { status: 'thinking-hard' })!.status, undefined, 'a status this app does not know has no mark')
  assert.equal(read('x', { since: Number.NaN })!.since, 0)
  assert.equal(read('x', { unread: 'yes' })!.unread, false)
})

test('a computer tells at most so many sessions', () => {
  const sessions = Array.from({ length: COMPUTER_LIST_MAX + 50 }, (_, n) => ({ id: `s${n}`, title: `Session ${n}`, vendor: 'claude', unread: false, since: 1 }))
  assert.equal(readComputerList({ rev: 'a:1', live: true, sessions })!.sessions.length, COMPUTER_LIST_MAX)
})

/** Runs what the app runs in a page, in a page whose oyakataList is `list`. */
async function askIn(list: unknown, rev: string | null = null): Promise<unknown> {
  const g = globalThis as { window?: unknown }
  g.window = { oyakataList: list }
  try {
    return await (0, eval)(computerListAsk(rev))
  } finally {
    delete g.window
  }
}

test('what the app runs in the page names no more than a telling it had', async () => {
  const asked: unknown[] = []
  await askIn((rev: unknown) => (asked.push(rev), ''), 'k3x:12')
  await askIn((rev: unknown) => (asked.push(rev), ''))
  await askIn((rev: unknown) => (asked.push(rev), ''), '"); alert(1); ("')
  assert.deepEqual(asked, ['k3x:12', '', ''], 'anything else asks from the start')
})

test('the answer leaves the page only as text no longer than it may be', async () => {
  const told = computerListText('k3x:1', true, [{ id: 's1', title: 'Build', vendor: 'claude', unread: false, since: 1 }])
  assert.equal(await askIn(() => told), told)
  assert.equal(await askIn(async () => told), told, 'once there is another')
  assert.equal(await askIn(() => 'x'.repeat(COMPUTER_LIST_TEXT_MAX + 1)), '', 'a longer one is not')
  assert.equal(await askIn(() => ({ rev: 'k3x:1', live: true, sessions: [] })), '', 'nor what is not text')
  assert.equal(await askIn(() => { throw new Error('no') }), '')
  assert.equal(await askIn(undefined), null, 'a page that tells none')
  assert.deepEqual(readComputerListText(told)?.sessions.map((s) => s.title), ['Build'])
  assert.equal(readComputerListText(computerListText('k3x:2', false, [], true))?.unpaired, true, 'a page not paired says so')
  assert.equal(readComputerListText(told)?.unpaired, undefined)
  assert.equal(readComputerListText(''), null)
  assert.equal(readComputerListText('{'), null)
})

test('a page tells those that go first, as much as is taken, within the length', () => {
  const sessions = Array.from({ length: COMPUTER_LIST_MAX + 50 }, (_, n) => ({
    id: `s${n}`, title: `"\\${'\u0007'.repeat(10)}`.repeat(400), projectName: '"'.repeat(1000), vendor: 'claude', unread: n === 230, since: n + 1,
  }))
  const text = computerListText('k3x:1', true, sessions)
  assert.ok(text.length <= COMPUTER_LIST_TEXT_MAX, `${text.length}`)
  const list = readComputerListText(text)!
  assert.equal(list.sessions.length, COMPUTER_LIST_MAX)
  assert.equal(list.sessions[0]!.id, 's230', 'one waiting for the person first')
  assert.equal(list.sessions[1]!.id, 's249', 'then the latest')
})

test("a computer's rows: what waits for the person first, the longest waiting at the top, then the latest", () => {
  const row = (id: string, since: number, extra: Record<string, unknown> = {}) => ({ id, title: id, vendor: 'claude', unread: false, since, status: 'waiting' as const, ...extra })
  const rows = computerListRows([row('old', 1), row('asks-late', 30, { status: 'needs-approval' }), row('new', 50), row('done-early', 10, { unread: true }), row('working', 60, { status: 'working', unread: true })])
  assert.deepEqual(rows.map((r) => r.id), ['done-early', 'asks-late', 'working', 'new', 'old'])
})

test("what waits first is what that computer counts as the person's turn", () => {
  const row = (id: string, since: number, extra: Partial<MobileSession> = {}): MobileSession => ({ id, title: id, vendor: 'claude', agent: 'Claude Code', folder: 'api', hasChat: true, unread: false, since, status: 'waiting', ...extra })
  const sessions = [
    row('answered-an-agent', 1, { unread: true, forAgent: true }),
    row('shell', 2, { vendor: 'shell', unread: true, status: 'quiet' }),
    row('cut-off', 3, { status: 'exited', unread: true }),
    row('cut-off-for-an-agent', 4, { status: 'exited', unread: true, forAgent: true }),
    row('answered-you', 10, { unread: true }),
    row('answered-before-a-restart', 20, { status: 'not-started', unread: true, replyWaits: true }),
    row('asks-an-agent', 30, { status: 'needs-approval', unread: true, forAgent: true }),
  ]
  const rows = computerListRows(readComputerListText(computerListText('k3x:1', true, sessions))!.sessions)
  const turns = phoneTurns(sessions).map((s) => s.id)
  assert.deepEqual(turns, ['cut-off', 'answered-you', 'answered-before-a-restart', 'asks-an-agent'])
  assert.deepEqual(rows.map((r) => r.id), [...turns, 'cut-off-for-an-agent', 'shell', 'answered-an-agent'])
  assert.equal(rows[2]!.status, 'waiting', 'shown as finished, as there')
})

test("what opens a listed session's chat names that session only", () => {
  assert.equal(computerChatOpen('s_build'), 'location.hash = "#chat=s_build"')
  assert.equal(computerChatOpen('x"; alert(1); "'), null)
})
