import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { apiKeysIn, withoutApiKeys } from './index.ts'

// Made up as the test runs: no key, not even a false one, is written in this file.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const some = (n: number, set = LETTERS): string => {
  for (;;) {
    const s = [...randomBytes(n)].map((b) => set[b % set.length]).join('')
    // Not one that looks like an example by chance.
    if (!/(.)\1{5}/.test(s) && new Set(s).size >= 8) return s
  }
}
const keys: [prefix: string, key: string][] = [
  ['sk-ant-', `sk-ant-api03-${some(93)}`],
  ['sk-or-', `sk-or-v1-${some(64, '0123456789abcdef')}`],
  ['sk-proj-', `sk-proj-${some(74)}_${some(74)}`],
  ['sk-', `sk-${some(48)}`],
  ['ghp_', `ghp_${some(36)}`],
  ['github_pat_', `github_pat_${some(22)}_${some(59)}`],
  ['AIza', `AIza${some(35)}`],
  ['AKIA', `AKIA${some(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`],
  ['sk_live_', `sk_live_${some(30)}`],
  ['npm_', `npm_${some(36)}`],
  ['xoxb-', `xoxb-${some(12, '0123456789')}-${some(12, '0123456789')}-${some(24)}`],
]

test('a key of a known vendor is found wherever it is written, and named by its beginning only', () => {
  for (const [prefix, key] of keys) {
    for (const [before, after] of [['', ''], ['use ', ' for this'], ['鍵は', 'です'], ['API_KEY=', ''], ['key: "', '",'], ['https://api.example.com/?key=', '&x=1'], ['one\n', '\ntwo']] as const) {
      const text = before + key + after
      assert.deepEqual(apiKeysIn(text), [{ prefix, at: before.length, length: key.length }], prefix + ' in ' + before)
      assert.equal(withoutApiKeys(text), before + after)
    }
  }
})

test('several are all found and all taken out', () => {
  const text = keys.map(([, key], i) => `${i}: ${key}`).join('\n')
  assert.deepEqual(apiKeysIn(text).map((k) => k.prefix), keys.map(([prefix]) => prefix))
  assert.equal(withoutApiKeys(text), keys.map((_, i) => `${i}: `).join('\n'))
})

test('ordinary text, examples of a key and what a page shows to everyone are left alone', () => {
  const google = `AIza${some(35)}`
  for (const text of [
    `commit ${some(40, '0123456789abcdef')}`,
    '3f2b9c1e-8d4a-4f6b-9e21-7c5a1b0d9e33',
    `sha256-${some(43)}=`,
    `data:image/png;base64,${some(400)}`,
    'const token = await getToken()',
    'API_KEY=your-api-key-here',
    'a sk-ant- key, or ghp_ and AKIA',
    `task-${some(48)}`,
    `sk-${'x'.repeat(40)}`,
    `sk-ant-api03-abc${'X'.repeat(90)}`,
    `ghp_${'1234'.repeat(9)}`,
    `AKIA${some(9, 'BCDFGHJKLN')}EXAMPLE`,
    `VITE_MAPS_KEY=${google}`,
    `NEXT_PUBLIC_FIREBASE_KEY: "${google}"`,
  ]) {
    assert.deepEqual(apiKeysIn(text), [], text)
    assert.equal(withoutApiKeys(text), text)
  }
  assert.equal(apiKeysIn(`MAPS_KEY=${google}`).length, 1)
})
