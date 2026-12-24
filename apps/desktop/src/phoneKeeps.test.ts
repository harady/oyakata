// What is left in the phone's storage once it leaves its computer (src/renderer/src/mobile/phoneKeeps.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'

// As the browser's: what is kept are its own properties.
const storage: Record<string, string> = Object.create({
  getItem(this: Record<string, string>, k: string) { return Object.hasOwn(this, k) ? this[k] : null },
  setItem(this: Record<string, string>, k: string, v: string) { this[k] = v },
  removeItem(this: Record<string, string>, k: string) { delete this[k] },
})
Object.assign(globalThis, { localStorage: storage })
const { saveJson } = await import('./renderer/src/storage.ts')
const { keepSentCards } = await import('./renderer/src/sentCards.ts')
const { keepCutReply } = await import('./renderer/src/cutReplies.ts')
const { forgetTheComputers, OF_THE_PHONE } = await import('./renderer/src/mobile/phoneKeeps.ts')

test('only how the phone was set up is left, whatever the chat kept', () => {
  for (const key of OF_THE_PHONE) storage[key] = '1'
  storage['another-page'] = 'not ours'
  keepSentCards('s_1', [{ id: 1, text: 'said', before: [] }])
  keepCutReply({ threadId: 't_1', at: 1, item: { kind: 'text', id: 'cut:m', text: 'half a reply', messageId: 'm' } })
  saveJson('oyakata.somethingNew', { text: 'kept by a part to come' })
  assert.match(JSON.stringify(storage), /said.*half a reply.*a part to come/)
  forgetTheComputers()
  assert.deepEqual(Object.keys(storage).sort(), [...OF_THE_PHONE, 'another-page'].sort())
})
