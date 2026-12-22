import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupUrlIn, VENDORS, vendorById } from './vendors.ts'

test("a vendor's setup page is given in the app's language where the vendor has one", () => {
  assert.equal(setupUrlIn(vendorById('claude'), 'ja'), 'https://code.claude.com/docs/ja/setup')
  assert.equal(setupUrlIn(vendorById('claude'), 'en'), 'https://code.claude.com/docs/en/setup')
  assert.equal(setupUrlIn(vendorById('codex'), 'ja'), 'https://learn.chatgpt.com/ja-JP/docs/codex/cli')
})

test('without one it is the English page, and without any page there is none', () => {
  assert.equal(setupUrlIn(vendorById('grok'), 'ja'), vendorById('grok').setupUrl)
  assert.equal(setupUrlIn(vendorById('shell'), 'ja'), undefined)
  for (const vendor of VENDORS) if (vendor.setupUrlTranslated) assert.ok(vendor.setupUrl, vendor.id)
})
