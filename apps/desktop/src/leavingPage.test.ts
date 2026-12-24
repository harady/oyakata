import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leavingPageName } from './shared/leavingPage.ts'

test('a page is named by its site, with the port of a local one', () => {
  assert.equal(leavingPageName('https://example.com/drafts/1?q=2'), 'example.com')
  assert.equal(leavingPageName('http://localhost:3000/'), 'localhost:3000')
})

test('a file is named by its name', () => {
  assert.equal(leavingPageName('file:///C:/docs/my%20form.html'), 'my form.html')
  assert.equal(leavingPageName('file:///docs/100%.html'), '100%.html')
})

test('what is no address is given as it is', () => {
  assert.equal(leavingPageName('nothing'), 'nothing')
})
