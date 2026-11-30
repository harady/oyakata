import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtInCommands, VENDORS } from '@oyakata/core'
import { ja } from './renderer/src/i18n.ja.ts'

test('every built-in command offered in the picker is described in Japanese too', () => {
  const missing = VENDORS.flatMap((v) => builtInCommands(v.id)).filter((c) => c.description && !ja[c.description])
  assert.deepEqual(missing.map((c) => c.description), [])
})
