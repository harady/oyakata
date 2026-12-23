import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { onItsDrive } from './main/drivePath.ts'

const windows = { skip: process.platform !== 'win32' }
const drives = async (path: string) => {
  if (path.toUpperCase() === 'Y:\\') return '\\\\server\\share\\team'
  if (path.toUpperCase() === 'C:\\') return 'C:\\'
  throw new Error('no such drive')
}

test('what is on a network drive is named by the drive it was reached from', windows, async () => {
  assert.equal(await onItsDrive('Y:\\app\\src', '\\\\server\\share\\team\\app', drives), 'Y:\\app')
  assert.equal(await onItsDrive('y:\\app', '//SERVER/share/team/app', drives), 'y:\\app')
  assert.equal(await onItsDrive('Y:\\', '\\\\server\\share\\team', drives), 'Y:\\')
})

test('another share, a folder above the drive and a local folder keep their names', windows, async () => {
  for (const other of ['\\\\server\\share\\team2\\app', '\\\\server\\share', '\\\\other\\share\\team\\app'])
    assert.equal(await onItsDrive('Y:\\link', other, drives), other)
  assert.equal(await onItsDrive('C:\\link', '\\\\server\\share\\team\\app', drives), '\\\\server\\share\\team\\app')
  assert.equal(await onItsDrive('Z:\\app', '\\\\server\\share\\team\\app', drives), '\\\\server\\share\\team\\app')
  assert.equal(await onItsDrive('\\\\server\\share\\team\\app', '\\\\server\\share\\team\\app', drives), '\\\\server\\share\\team\\app')
  assert.equal(await onItsDrive('Y:\\app', 'C:\\app', drives), 'C:\\app')
})
