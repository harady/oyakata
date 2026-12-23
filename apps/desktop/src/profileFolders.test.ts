import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pruneProfileFolders } from './main/profileFolders.ts'

test('only the newest profile folders stay, and nothing else in the logs folder is touched', () => {
  const logs = mkdtempSync(join(tmpdir(), 'profile-folders-'))
  for (const day of ['01', '02', '03', '04', '05', '06', '07']) mkdirSync(join(logs, `profile-202612${day}-101010`))
  writeFileSync(join(logs, 'main.log'), 'log')
  mkdirSync(join(logs, 'profile-notes'))
  pruneProfileFolders(logs, 5)
  assert.deepEqual(readdirSync(logs).sort(), ['main.log', 'profile-20261203-101010', 'profile-20261204-101010', 'profile-20261205-101010', 'profile-20261206-101010', 'profile-20261207-101010', 'profile-notes'])
})

test('a logs folder that is not there is not an error', () => {
  pruneProfileFolders(join(tmpdir(), 'no-such-logs-folder-' + Date.now()))
})
