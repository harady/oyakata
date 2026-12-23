import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { seenText } from './seenText.ts'

test('what can be read stays as it is', () => {
  // Japanese with its wide space, accents, Korean, Hindi, and emoji of one and of several characters.
  for (const text of ['C:\\Users\\me\\my project', '/home/me/\u30d7\u30ed\u30b8\u30a7\u30af\u30c8\u3000\u305d\u306e\u4e00', 'C:\\\u00e9\\\ud55c\uad6d\uc5b4\\\u0928\u092e\u0938\u094d\u0924\u0947', 'a  b', '~/\ud83d\ude00', '~/\ud83d\udc69\u200d\ud83d\udcbb \u2764\ufe0f \ud83d\udc69\ud83c\udffd\u200d\ud83d\udcbb \u2764\ufe0f\u200d\ud83d\udd25', '']) assert.equal(seenText(text), text)
})

test('what would not be seen is spelled out', () => {
  assert.equal(seenText('C:\\safe\u202egnp.\\x'), 'C:\\safe\\u{202e}gnp.\\x')
  assert.equal(seenText('a\u200bb\ufeffc\u3164d'), 'a\\u{200b}b\\u{feff}c\\u{3164}d')
  assert.equal(seenText('a\nb\tc\u00a0d'), 'a\\u{a}b\\u{9}c\\u{a0}d')
  // Outside an emoji, what joins them is not seen.
  assert.equal(seenText('a\u200db\ufe0f'), 'a\\u{200d}b\\u{fe0f}')
  assert.equal(seenText('one   two '), 'one\\u{20}\\u{20}\\u{20}two\\u{20}')
  assert.equal(seenText('\udb40\udc41'), '\\u{e0041}')
  // Nor are the letters a flag of a region is written with: they could hold any text.
  assert.equal(seenText('\ud83c\udff4\udb40\udc67\udb40\udc7f'), '\ud83c\udff4\\u{e0067}\\u{e007f}')
})
