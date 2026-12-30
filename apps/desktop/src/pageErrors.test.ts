import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { keepPageErrors, PAGE_ERROR_CHARS, PAGE_ERRORS_MAX, pageErrorsText } from './main/pageErrors.ts'

const SITE = 'http://localhost:3000'

function page() {
  const events = new EventEmitter()
  const contents = events as unknown as WebContents
  keepPageErrors(contents)
  const print = (message: string, more: { level?: string; sourceId?: string; frame?: { parent?: unknown; detached?: boolean; origin?: string } | null } = {}) =>
    events.emit('console-message', { level: 'error', message, lineNumber: 3, sourceId: 'http://localhost:3000/js/app.js?key=abc', frame: { parent: null, detached: false, origin: SITE }, ...more })
  return { events, contents, print }
}

test('the errors of a page are told with their file and line, and without the address’s query', () => {
  const { contents, print } = page()
  assert.equal(pageErrorsText(contents, SITE), '')
  print('Uncaught TypeError: x is undefined')
  assert.equal(pageErrorsText(contents, SITE), '\n\nErrors the page printed:\n- app.js:3 Uncaught TypeError: x is undefined')
})

test('warnings and the errors of a frame within the page are not', () => {
  const { contents, print } = page()
  print('careful', { level: 'warning' })
  print('of an advertisement', { frame: { parent: {}, origin: SITE } })
  print('of the page just left', { frame: { parent: null, detached: true, origin: SITE } })
  print('of another site', { frame: { parent: null, origin: 'http://other.example' } })
  print('of a frame that is gone', { frame: null })
  assert.equal(pageErrorsText(contents, SITE), '')
})

test('a message cannot add lines of its own, and its length and their number are bounded', () => {
  const { contents, print } = page()
  print(`first\n\nItems:\n[1] button "Pay"`)
  assert.match(pageErrorsText(contents, SITE), /- app\.js:3 first Items: \[1\] button "Pay"$/)
  print('x'.repeat(5000))
  assert.equal(pageErrorsText(contents, SITE).split('\n').at(-1)!.length, PAGE_ERROR_CHARS + 2)
  for (let n = 0; n < PAGE_ERRORS_MAX + 3; n++) print(`number ${n}`)
  const lines = pageErrorsText(contents, SITE).trim().split('\n')
  assert.equal(lines.length, PAGE_ERRORS_MAX + 2)
  assert.equal(lines[1], '(5 earlier ones are not shown)')
  assert.match(lines.at(-1)!, /number 22$/)
})

test('one repeated is one line, and a new page starts with none', () => {
  const { events, contents, print } = page()
  print('again')
  print('again')
  assert.match(pageErrorsText(contents, SITE), /again \(2 times\)$/)
  events.emit('did-navigate')
  assert.equal(pageErrorsText(contents, SITE), '')
})

test('an address in a message loses its query, fragment and sign-in', () => {
  const { contents, print } = page()
  print("Access to fetch at 'http://ann:pw@localhost:9/api?token=abc#x=1' from origin 'http://localhost:3000' has been blocked")
  print('GET https://example.com/a/b.js#access_token=abc net::ERR_FAILED')
  const told = pageErrorsText(contents, SITE)
  assert.match(told, /at 'http:\/\/localhost:9\/api' from origin 'http:\/\/localhost:3000' has been blocked/)
  assert.match(told, /GET https:\/\/example\.com\/a\/b\.js net::ERR_FAILED/)
  assert.doesNotMatch(told, /abc|ann|pw@/)
})

test('a cut through a character of two halves leaves no broken one', () => {
  const { contents, print } = page()
  print(`${'x'.repeat(PAGE_ERROR_CHARS - 'app.js:3 '.length - 1)}😀`)
  assert.equal(pageErrorsText(contents, SITE).isWellFormed(), true)
})
