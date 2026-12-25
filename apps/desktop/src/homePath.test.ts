import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromHome } from './shared/homePath.ts'

test('a settings file of the home folder is named from there, any other in full', () => {
  assert.equal(fromHome('C:\\Users\\me\\.claude\\settings.json', 'c:\\Users\\me', '.claude'), '~/.claude/settings.json')
  assert.equal(fromHome('/home/me/.claude/settings.json', '/home/me/', '.claude'), '~/.claude/settings.json')
  for (const file of ['/home/me/app/.claude/settings.json', '/home/you/.claude/settings.json', '/home/ME/.claude/settings.json', '/home/me/.claude/other/settings.json'])
    assert.equal(fromHome(file, '/home/me', '.claude'), file)
})
