import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProtectedFile } from './protectedFiles.ts'

test('the settings that change how an agent runs are protected, wherever the folder is', () => {
  assert.equal(isProtectedFile('/work/app/.mcp.json'), true)
  assert.equal(isProtectedFile('C:\\work\\app\\.claude\\settings.json'), true)
  assert.equal(isProtectedFile('/work/app/.claude/SETTINGS.JSON'), true)
})

test('other files are not, even with the same names elsewhere', () => {
  assert.equal(isProtectedFile('/work/app/settings.json'), false)
  assert.equal(isProtectedFile('/work/app/.claude/commands/settings.json'), false)
  assert.equal(isProtectedFile('/work/app/mcp.json'), false)
  assert.equal(isProtectedFile('/work/app/.claude/settings.local.json'), false)
  assert.equal(isProtectedFile(''), false)
})
