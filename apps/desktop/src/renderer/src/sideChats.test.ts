import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from '@oyakata/core'
import { loadAsBuilt } from '../../mainImports.ts'

loadAsBuilt()
const { openSideChat, sideChatOf, typeInSideChat } = await import('./sideChats.ts')

test('what is typed in a side chat stays as its conversation gets its name, and goes with another conversation', () => {
  const chat = (vendorSessionId?: string) => ({ id: 's', vendor: 'codex', vendorSessionId }) as Session
  openSideChat(chat())
  typeInSideChat('s', { text: 'Where is it kept?' })
  assert.equal(sideChatOf(chat('one'))?.text, 'Where is it kept?')
  openSideChat(chat('one'))
  assert.equal(sideChatOf(chat('one'))?.text, 'Where is it kept?')
  assert.equal(sideChatOf(chat('two')), undefined)
  openSideChat(chat('two'))
  assert.equal(sideChatOf(chat('two'))?.text, '')
})
