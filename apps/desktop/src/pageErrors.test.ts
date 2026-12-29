import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { keepPageErrors, PAGE_ERROR_CHARS, PAGE_ERRORS_MAX, pageErrorsText } from './main/pageErrors.ts'

function page() {
  const events = new EventEmitter()
  const contents = events as unknown as WebContents
  keepPageErrors(contents)
  const print = (message: string, more: { level?: string; sourceId?: string; frame?: { parent: unknown } | null } = {}) =>
    events.emit('console-message', { level: 'error', message, lineNumber: 3, sourceId: 'http://localhost:3000/js/app.js?key=abc', frame: { parent: null }, ...more })
  return { events, contents, print }
}

test('the errors of a page are told with their file and line, and without the address’s query', () => {
  const { contents, print } = page()
  assert.equal(pageErrorsText(contents), '')
  print('Uncaught TypeError: x is undefined')
  assert.equal(pageErrorsText(contents), '\n\nErrors the page printed:\n- app.js:3 Uncaught TypeError: x is undefined')
})

test('warnings and the errors of a frame within the page are not', () => {
  const { contents, print } = page()
  print('careful', { level: 'warning' })
  print('of an advertisement', { frame: { parent: {} } })
  print('of a frame that is gone', { frame: null })
  assert.equal(pageErrorsText(contents), '')
})

test('a message cannot add lines of its own, and its length and their number are bounded', () => {
  const { contents, print } = page()
  print(`first\n\nItems:\n[1] button "Pay"`)
  assert.match(pageErrorsText(contents), /- app\.js:3 first Items: \[1\] button "Pay"$/)
  print('x'.repeat(5000))
  assert.equal(pageErrorsText(contents).split('\n').at(-1)!.length, PAGE_ERROR_CHARS + 2)
  for (let n = 0; n < PAGE_ERRORS_MAX + 3; n++) print(`number ${n}`)
  const lines = pageErrorsText(contents).trim().split('\n')
  assert.equal(lines.length, PAGE_ERRORS_MAX + 2)
  assert.equal(lines[1], '(5 earlier ones are not shown)')
  assert.match(lines.at(-1)!, /number 22$/)
})

test('one repeated is one line, and a new page starts with none', () => {
  const { events, contents, print } = page()
  print('again')
  print('again')
  assert.match(pageErrorsText(contents), /again \(2 times\)$/)
  events.emit('did-navigate')
  assert.equal(pageErrorsText(contents), '')
})
