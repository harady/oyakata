import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shownAsked, shownPlan, shownText, shownWords } from './shared/shownText.ts'

test('letters that cannot be seen are shown as their codes', () => {
  for (const [letter, code] of [['\u200b', '200B'], ['\u202e', '202E'], ['\u2066', '2066'], ['\u200f', '200F'], ['\u061c', '061C'], ['\u00a0', '00A0'], ['\u3000', '3000'],
    ['\u3164', '3164'], ['\u2800', '2800'], ['\u2028', '2028'], ['\r', '000D'], ['\u001b', '001B'], ['\u0085', '0085'], ['\ufe0f', 'FE0F'], ['\ue000', 'E000'], ['\ud800', 'D800'], ['\u{e0041}', 'E0041']] as const)
    assert.equal(shownText(`a${letter}b`), `a<U+${code}>b`)
  assert.equal(shownText('a\u200bb', encodeURIComponent), 'a%E2%80%8Bb')
})

test('all else stays as it is', () => {
  for (const text of ['node "C:/hooks/check.mjs" --all | tee log.txt\n\tif [ "$1" ]; then', '設計メモ é ü ✓ 😀']) assert.equal(shownText(text), text)
})

test('words to be read keep their emoji and wide spaces whole, and show other unseen letters', () => {
  const words = '1. 設定　→ キー\n2. ⚠️ 👨‍👩‍👧 👍🏽 🇯🇵 1️⃣ café\u00a0ok'
  assert.equal(shownWords(words), words)
  assert.equal(shownWords('a\u202eb\u200bc\u2066'), 'a<U+202E>b<U+200B>c<U+2066>')
  // The letters that join emoji, where they join none.
  assert.equal(shownWords('a\u200db\ufe0f'), 'a<U+200D>b<U+FE0F>')
})

test('a request shows each letter that cannot be seen as its code, but for those of a whole emoji', () => {
  for (const tool of ['Bash', 'Shell', 'execute', 'a_new_tool']) {
    assert.equal(shownAsked(tool, 'echo "⚠️ 直し"\n\techo ok'), 'echo "⚠️ 直し"\n\techo ok')
    assert.equal(shownAsked(tool, 'a\u202eb\u3000c\u00a0d\re'), 'a<U+202E>b<U+3000>c<U+00A0>d<U+000D>e')
  }
  assert.equal(shownPlan('1. 設定\r\n2. a\u200bb'), '1. 設定\n2. a<U+200B>b')
  for (const tool of ['Write', 'edit']) assert.equal(shownAsked(tool, 'a\u202eb\u3000c\u00a0d\re'), 'a<U+202E>b\u3000c\u00a0d<U+000D>e')
})
