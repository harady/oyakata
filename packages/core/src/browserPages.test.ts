import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  browserAddress,
  closeTab,
  createInitialState,
  fileAddress,
  forgetClosedPages,
  isOtherTab,
  isWebTab,
  openBrowserPage,
  parseState,
  savedState,
  sessionsInLayout,
  setBrowserPage,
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

test('a file’s address from its path', () => {
  assert.equal(fileAddress('C:\\Users\\me\\site\\report.html'), 'file:///C:/Users/me/site/report.html')
  assert.equal(fileAddress('/home/me/a b/#1.html'), 'file:///home/me/a%20b/%231.html')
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
