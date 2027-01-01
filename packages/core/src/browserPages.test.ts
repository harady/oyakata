import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addWorkbench,
  archiveWorkbench,
  BROWSER_PAGES_MAX,
  browserAddress,
  browserAddressOrSearch,
  matchLocalBrowserPages,
  parsePdfView,
  pdfViewAddress,
  setBrowserPageView,
  matchingWebAddress,
  clearLocalHistory,
  closeTab,
  createInitialState,
  fileAddress,
  forgetClosedPages,
  isOtherTab,
  isWebTab,
  openBrowserPage,
  openComputerPage,
  panesOf,
  parseState,
  parseRecentLocalPages,
  rememberLocalBrowserPage,
  restoreWorkbench,
  savedState,
  sessionsInLayout,
  setBrowserPage,
  setBrowserPageMuted,
  setBrowserPageProfile,
  parseBrowserPages,
  setPaneSession,
  updateLayout,
  webTabId,
  webTabPage,
  type AppState,
} from './index.ts'

test('what an address typed or a link is taken to mean', () => {
  assert.equal(browserAddress('https://example.com/a'), 'https://example.com/a')
  assert.equal(browserAddress('  http://localhost:3000  '), 'http://localhost:3000')
  assert.equal(browserAddress('localhost:5173/app'), 'http://localhost:5173/app')
  assert.equal(browserAddress('127.0.0.1:8080'), 'http://127.0.0.1:8080')
  assert.equal(browserAddress('example.com/docs'), 'https://example.com/docs')
  assert.equal(browserAddress('file:///C:/site/report.html'), 'file:///C:/site/report.html')
  // Nothing else is ever loaded.
  for (const no of ['', 'javascript:alert(1)', 'data:text/html,x', 'chrome://settings', 'ftp://example.com', 'two words', 'file://server/share']) assert.equal(browserAddress(no), null, no)
})

test('the address field searches words and an explicit query while retaining address validation', () => {
  assert.equal(browserAddressOrSearch(' localhost:5173/app '), 'http://localhost:5173/app')
  assert.equal(browserAddressOrSearch('file:///C:/docs/page.html'), 'file:///C:/docs/page.html')
  for (const query of ['hello world', '? example.com', '? one/two & three']) {
    const address = new URL(browserAddressOrSearch(query)!)
    assert.equal(address.hostname, 'www.google.com')
    assert.equal(address.searchParams.get('q'), query.replace(/^\?\s*/, ''))
  }
  for (const input of ['', '? ', 'javascript:alert(1)', 'https://', './docs/index.html', 'C:\\docs\\index.html']) {
    assert.equal(browserAddressOrSearch(input), null, input)
  }
})

test('a local address with a query or fragment right after it opens as that page', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    for (const port of ['', ':5173']) {
      for (const rest of ['?view=sample', '#sample']) {
        const input = host + port + rest
        assert.equal(browserAddress(input), `http://${input}`, input)
        assert.equal(browserAddressOrSearch(input), `http://${input}`, input)
      }
    }
  }
  // A leading question mark still searches.
  assert.equal(new URL(browserAddressOrSearch('?localhost?view=sample')!).hostname, 'www.google.com')
})

test('history ranks exact matches first and web tabs keep distinct destinations', () => {
  const approximate = 'http://localhost:3000/newest-page'
  const exact = 'http://localhost:3000/nepa'
  assert.deepEqual(matchLocalBrowserPages([approximate, exact, 'http://localhost/a'], 'NEPA'), [exact, approximate])
  const address = new URL('https://example.com/path?term=old#section')
  assert.equal(matchingWebAddress('https://EXAMPLE.com:443/path?term=old#section', address), true)
  assert.equal(matchingWebAddress('https://example.com/path?term=new#section', address), false)
  assert.equal(matchingWebAddress('https://example.com/path?term=old#other', address), false)
  assert.equal(matchingWebAddress('about:blank', address), false)
})

test('a file’s address from its path', () => {
  assert.equal(fileAddress('C:\\Users\\me\\site\\report.html'), 'file:///C:/Users/me/site/report.html')
  assert.equal(fileAddress('/home/me/a b/#1.html'), 'file:///home/me/a%20b/%231.html')
})

test('recent local pages keep only distinct loopback paths, newest first, per workbench', () => {
  let state = createInitialState()
  const first = state.activeWorkbenchId
  state = addWorkbench(state, 'Other')
  const second = state.activeWorkbenchId
  for (let i = 0; i < 21; i++) state = rememberLocalBrowserPage(state, first, `http://localhost:3000/route-${i}?key=sample#section`)
  state = rememberLocalBrowserPage(state, first, 'http://localhost:3000/route-1')
  state = rememberLocalBrowserPage(state, second, 'https://[::1]:443/another')
  const afterRestart = parseState(JSON.parse(JSON.stringify(savedState(state))))!
  const history = afterRestart.workbenches[0]!.recentLocalPages!
  assert.equal(history.length, 20)
  assert.equal(history[0], 'http://localhost:3000/route-1')
  assert.equal(history[1], 'http://localhost:3000/route-20')
  assert.ok(!history.includes('http://localhost:3000/route-0'))
  assert.deepEqual(afterRestart.workbenches[1]!.recentLocalPages, ['https://[::1]/another'])
  assert.equal(rememberLocalBrowserPage(state, first, 'https://example.com/localhost'), state)
  assert.equal(rememberLocalBrowserPage(state, 'missing', 'http://localhost/'), state)
})

test('history ranges use the last visit across workbenches, including the cutoff, after a restart', () => {
  const hour = 3_600_000
  const now = 1_800_000_000_000
  let state = createInitialState()
  const first = state.activeWorkbenchId
  const base = 'http://localhost/'
  state.workbenches[0]!.recentLocalPages = [base + 'undated']
  for (const age of [169, 168, 24, 1]) {
    state = rememberLocalBrowserPage(state, first, base + age, now - age * hour)
  }
  state = addWorkbench(state, 'Other')
  state = rememberLocalBrowserPage(state, state.activeWorkbenchId, base, now - 200 * hour)
  state = rememberLocalBrowserPage(state, state.activeWorkbenchId, base, now)
  const restored = parseState(savedState(state))!
  const recent = clearLocalHistory(restored, 'hour', now)
  assert.equal(recent.workbenches[1]!.recentLocalPages, undefined)
  assert.deepEqual(recent.workbenches[0]!.recentLocalPages, ['24', '168', '169', 'undated'].map((path) => base + path))
  const day = clearLocalHistory(parseState(savedState(recent))!, 'day', now)
  assert.deepEqual(day.workbenches[0]!.recentLocalPages, [base + '168', base + '169', base + 'undated'])
  const week = clearLocalHistory(day, 'week', now)
  assert.deepEqual(week.workbenches[0]!.recentLocalPages, [base + '169', base + 'undated'])
  assert.deepEqual(week.workbenches[0]!.recentLocalPageTimes, [now - 169 * hour, 0])
  const all = parseState(savedState(clearLocalHistory(week, 'all', now)))!
  assert.ok(all.workbenches.every((w) => !w.recentLocalPages && !w.recentLocalPageTimes))
})

test('a partial list of dates cannot make an undated address eligible for removal', () => {
  const state = createInitialState()
  const pages = ['http://localhost/a', 'http://localhost/b']
  state.workbenches[0]!.recentLocalPages = pages
  state.workbenches[0]!.recentLocalPageTimes = [Date.now()]
  const restored = parseState(savedState(state))!
  assert.deepEqual(clearLocalHistory(restored, 'week').workbenches[0]!.recentLocalPages, pages)
})

test('restored history excludes credentials, queries, fragments and addresses outside loopback', () => {
  assert.deepEqual(parseRecentLocalPages([
    null,
    17,
    'file:///example.html',
    'http://0.0.0.0/path',
    'https://localhost.example.test/a',
    'http://localhost@192.168.0.1/a',
    'https://username:password@localhost/path?token=example#fragment',
    'https://localhost/path',
    'http://127.0.0.1:1234/other',
  ]), ['https://localhost/path', 'http://127.0.0.1:1234/other'])
  assert.equal(parseState(savedState(createInitialState()))!.workbenches[0]!.recentLocalPages, undefined)
})

test('open tabs keep their pages and notes beyond the limit, including in an archived workbench', () => {
  let s = createInitialState()
  const first = s.activeWorkbenchId
  const count = BROWSER_PAGES_MAX + 1
  for (let i = 0; i < count; i++) {
    const { state, page } = openBrowserPage(s, 'https://example.com/' + i, 'p' + i, 'work1')
    s = updateLayout(state, first, (l) => setPaneSession(l, panesOf(l)[0]!.id, webTabId(page.id)))
  }
  assert.equal(s.browserPages?.length, count)
  s = addWorkbench(s, 'Second')
  const { state, page } = openComputerPage(s, 'https_desk.example.ts.net_443', 'remote')!
  s = updateLayout(state, s.activeWorkbenchId, (l) => setPaneSession(l, panesOf(l)[0]!.id, webTabId(page.id)))
  assert.equal(s.browserPages?.length, count + 1)
  const note = { id: 'n1', pageId: 'p0', selector: 'main', body: 'Keep this' }
  const back = parseState({ ...JSON.parse(JSON.stringify(savedState(s))), pageNotes: [note] })!
  assert.deepEqual(back.browserPages, s.browserPages)
  assert.equal(back.pageNotes?.[0]?.body, note.body)
  const archived = parseState(savedState(archiveWorkbench(back, first)))!
  assert.equal(archived.archivedWorkbenches?.[0]?.pages?.length, count)
  const restored = restoreWorkbench(archived, first)
  assert.equal(restored.browserPages?.length, count + 1)
  assert.equal(restored.pageNotes?.[0]?.body, note.body)
  assert.equal(parseBrowserPages(s.browserPages).length, BROWSER_PAGES_MAX)
})

test('a page is opened as a tab, follows where it goes, and is let go with its tab', () => {
  let s: AppState = createInitialState()
  const wb = s.workbenches[0]!
  const paneId = wb.layout.kind === 'pane' ? wb.layout.id : (wb.layout.children[0] as { id: string }).id
  const opened = openBrowserPage(s, 'localhost:3000', 'p1')
  assert.deepEqual(opened.page, { id: 'p1', url: 'http://localhost:3000' })
  s = updateLayout(opened.state, wb.id, (l) => setPaneSession(l, paneId, webTabId('p1')))
  // A page's tab is no session's.
  assert.equal(isWebTab(webTabId('p1')) && isOtherTab(webTabId('p1')), true)
  assert.equal(webTabPage(webTabId('p1')), 'p1')
  assert.deepEqual(sessionsInLayout(s.workbenches[0]!.layout), [])
  // It went somewhere, and was named.
  s = setBrowserPage(s, 'p1', { url: 'http://localhost:3000/b', title: 'B' })
  assert.deepEqual(s.browserPages, [{ id: 'p1', url: 'http://localhost:3000/b', title: 'B' }])
  // Somewhere it may not be taken: kept where it was.
  assert.equal(setBrowserPage(s, 'p1', { url: 'javascript:x' }), s)
  // Kept across a restart, its tab with it.
  const back = parseState(JSON.parse(JSON.stringify(savedState(s))))!
  assert.deepEqual(back.browserPages, s.browserPages)
  assert.deepEqual(back.workbenches[0]!.layout, s.workbenches[0]!.layout)
  // Its tab closed: let go.
  const closed = forgetClosedPages(updateLayout(s, wb.id, (l) => closeTab(l, paneId, webTabId('p1'))))
  assert.equal('browserPages' in closed, false)
  // A page with no tab (left by a version that knew no pages) is let go on reading.
  const raw = JSON.parse(JSON.stringify(savedState(s)))
  raw.browserPages.push({ id: 'orphan', url: 'https://example.com' }, { id: 'bad id!', url: 'https://x.com' })
  assert.deepEqual(parseState(raw)!.browserPages?.map((p) => p.id), ['p1'])
})

test('a muted page stays muted as it goes on and when the app starts again', () => {
  const { state: s1 } = openBrowserPage(createInitialState(), 'https://example.com', 'w1')
  const muted = setBrowserPageMuted(s1, 'w1', true)
  assert.equal(muted.browserPages![0]!.muted, true)
  assert.equal(setBrowserPageMuted(muted, 'w1', true), muted)
  assert.equal(setBrowserPageMuted(muted, 'gone', true), muted)
  const moved = setBrowserPageProfile(setBrowserPage(muted, 'w1', { url: 'https://example.com/next', title: 'Next' }), 'w1', 'work1')
  assert.equal(moved.browserPages![0]!.muted, true)
  assert.deepEqual(setBrowserPageMuted(muted, 'w1', false).browserPages, s1.browserPages)
  assert.deepEqual(parseBrowserPages([{ id: 'w1', url: '', muted: true }, { id: 'w2', url: '', muted: 'yes' }]), [{ id: 'w1', url: '', muted: true }, { id: 'w2', url: '' }])
})

test('a page keeps the profile it was opened in, and can move to another', () => {
  const s0 = createInitialState()
  const { state: s1, page } = openBrowserPage(s0, 'https://example.com', 'w1', 'work1')
  assert.equal(page.profile, 'work1')
  assert.equal(openBrowserPage(s0, 'https://example.com', 'w2').page.profile, undefined)
  const moved = setBrowserPageProfile(s1, 'w1', undefined)
  assert.equal(moved.browserPages![0]!.profile, undefined)
  assert.equal('profile' in moved.browserPages![0]!, false)
  assert.equal(setBrowserPageProfile(moved, 'w1', undefined), moved)
  const titled = setBrowserPage(s1, 'w1', { title: 'Hi' })
  assert.equal(titled.browserPages![0]!.profile, 'work1', 'a new title keeps the profile')
  assert.deepEqual(parseBrowserPages([{ id: 'w1', url: 'https://example.com', profile: 'work1' }, { id: 'w2', url: '', profile: '../x' }]).map((p) => p.profile), ['work1', undefined])
})

test('a local PDF keeps where it was read, and opens there again', () => {
  const address = fileAddress('C:/docs/report.pdf')
  const { state } = openBrowserPage(createInitialState(), address, 'w1')
  const read = setBrowserPageView(state, 'w1', { page: 3, zoom: 150, x: 0, y: 42 })
  assert.deepEqual(read.browserPages![0]!.pdfView, { page: 3, zoom: 150, x: 0, y: 42 })
  assert.equal(setBrowserPageView(read, 'w1', { page: 3, zoom: 150, x: 0, y: 42 }), read, 'the same place changes nothing')
  assert.equal(setBrowserPageView(read, 'w1', { page: 0, zoom: 150, x: 0, y: 0 }).browserPages![0]!.pdfView, undefined, 'not a place: none kept')
  assert.equal(setBrowserPageView(read, 'w1', undefined).browserPages![0]!.pdfView, undefined)
  assert.equal(pdfViewAddress(address, read.browserPages![0]!.pdfView), `${address}#page=3&zoom=150,0,42`)
  assert.equal(pdfViewAddress(`${address}#page=9`, read.browserPages![0]!.pdfView), `${address}#page=3&zoom=150,0,42`, 'its own place replaces an earlier one')
  assert.equal(pdfViewAddress(`${address}#page=9`, undefined), `${address}#page=9`)
  // The same document seen again keeps its place; another one does not.
  assert.deepEqual(setBrowserPage(read, 'w1', { url: `${address}#page=3&zoom=150,0,42` }).browserPages![0]!.pdfView, { page: 3, zoom: 150, x: 0, y: 42 })
  assert.equal(setBrowserPage(read, 'w1', { url: fileAddress('C:/docs/other.pdf') }).browserPages![0]!.pdfView, undefined)
  assert.equal(setBrowserPage(read, 'w1', { title: 'Report' }).browserPages![0]!.pdfView?.page, 3)
  // Only a local PDF has one.
  const web = openBrowserPage(createInitialState(), 'https://example.com/a.pdf', 'w2').state
  assert.equal(setBrowserPageView(web, 'w2', { page: 2, zoom: 100, x: 0, y: 0 }), web)
  assert.equal(pdfViewAddress('https://example.com/a.pdf', { page: 2, zoom: 100, x: 0, y: 0 }), 'https://example.com/a.pdf')
})

test('a saved PDF place is cleaned, and left out when it is not a place', () => {
  const address = fileAddress('C:/docs/report.pdf')
  const parsed = parseBrowserPages([
    { id: 'a', url: address, pdfView: { page: 2, zoom: 120.4, x: -5, y: 10.6 } },
    { id: 'b', url: address, pdfView: { page: 'two', zoom: 100, x: 0, y: 0 } },
    { id: 'c', url: 'https://example.com/a.pdf', pdfView: { page: 2, zoom: 100, x: 0, y: 0 } },
    { id: 'd', url: address, pdfView: { page: 2, zoom: 1e9, x: 0, y: 0 } },
  ])
  assert.deepEqual(parsed[0]!.pdfView, { page: 2, zoom: 120, x: 0, y: 11 })
  assert.equal(parsed[1]!.pdfView, undefined)
  assert.equal(parsed[2]!.pdfView, undefined)
  assert.equal(parsed[3]!.pdfView?.zoom, 1000)
  assert.equal(parsePdfView(null), null)
  assert.equal(parsePdfView({ page: 1.5, zoom: 100, x: 0, y: 0 }), null)
})
