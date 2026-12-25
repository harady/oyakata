import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, statfsSync, truncateSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { isWhole, missingRoom, roomFor, ROOM_TO_SPARE } from './main/updateInstallable.ts'
import { roomText } from './renderer/src/roomText.ts'

const folder = mkdtempSync(join(tmpdir(), 'oyakata-installable-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const file = join(folder, 'setup.exe')
const words = Buffer.alloc(3 * 1024 * 1024, 'installer')
const sha512 = createHash('sha512').update(words).digest('base64')

test('a file is whole only as it was announced: not cut short, changed or gone', async () => {
  writeFileSync(file, words)
  assert.equal(await isWhole(file, sha512), true)
  truncateSync(file, words.length - 1)
  assert.equal(await isWhole(file, sha512), false)
  writeFileSync(file, Buffer.alloc(words.length, 'other'))
  assert.equal(await isWhole(file, sha512), false)
  rmSync(file)
  assert.equal(await isWhole(file, sha512), false)
})

test('Windows needs room for the installer and the app once more, where the temporary folder is', () => {
  const at = { platform: 'win32' as const, app: 'C:\\app', temp: 'D:\\temp' }
  const sizes = { download: 100, installed: 400 }
  assert.deepEqual(roomFor(at, sizes, true), [{ folder: 'D:\\temp', bytes: 500 + ROOM_TO_SPARE }])
  assert.deepEqual(roomFor(at, sizes, false), [{ folder: 'D:\\temp', bytes: 500 + ROOM_TO_SPARE }, { folder: 'C:\\app', bytes: ROOM_TO_SPARE }])
})

test('an AppImage needs room only when it comes from another disk; a package is the package manager’s', () => {
  const at = { platform: 'linux' as const, app: '/opt/app', temp: '/tmp' }
  const appImage = join(folder, 'Example.AppImage')
  assert.deepEqual(roomFor({ ...at, appImage }, { download: 100, installed: 0 }, false), [{ folder: dirname(appImage), bytes: 100 + ROOM_TO_SPARE }])
  assert.deepEqual(roomFor({ ...at, appImage }, { download: 100, installed: 0 }, true), [])
  assert.deepEqual(roomFor(at, { download: 100, installed: 400 }, false), [])
})

test('what is missing is told from the disk; nothing is when it cannot be read', async () => {
  writeFileSync(file, words)
  const at = { platform: 'win32' as const, app: folder, temp: folder }
  const free = () => { const disk = statfsSync(folder); return disk.bavail * disk.bsize }
  const need = 2 * words.length + ROOM_TO_SPARE
  const { bytes: missing, drive } = await missingRoom(file, at)
  assert.equal(drive, undefined, 'with one drive there is nothing to tell apart')
  // Other programs write meanwhile: only that it is about what the disk says.
  assert.ok(Math.abs(missing - Math.max(0, need - free())) < 500e6, `${missing} missing with ${free()} free`)
  assert.deepEqual(await missingRoom(join(folder, 'gone.exe'), at), { bytes: 0 })
  assert.deepEqual(await missingRoom(file, { ...at, app: join(folder, 'no such folder') }), { bytes: 0 })
})

test('with two drives, the one that is short is told', async (t) => {
  // The app on D:, the temporary folder on C:. Disks are made up: 300 MB is asked of each at least.
  const free: Record<string, number> = {}
  const fs = await import('node:fs/promises')
  t.mock.method(fs.default, 'stat', async (path: string) => ({ dev: path[0] === 'D' ? 2 : 1, size: 100e6 }))
  t.mock.method(fs.default, 'readdir', async () => [])
  t.mock.method(fs.default, 'statfs', async (path: string) => ({ bavail: free[path[0]!], bsize: 1 }))
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const at = { platform: 'win32' as const, app: 'D:\\app', temp: 'c:\\temp' }
  Object.assign(free, { D: 0, c: 1e9 })
  assert.deepEqual(await missingRoom('c:\\setup.exe', at), { bytes: ROOM_TO_SPARE, drive: 'D:' })
  Object.assign(free, { D: 1e9, c: 0 })
  assert.deepEqual(await missingRoom('c:\\setup.exe', at), { bytes: 100e6 + ROOM_TO_SPARE, drive: 'C:' })
  Object.assign(free, { D: 1e9, c: 1e9 })
  assert.deepEqual(await missingRoom('c:\\setup.exe', at), { bytes: 0 })
})

test('the space to free is rounded up', () => {
  assert.equal(roomText(1), '50 MB')
  assert.equal(roomText(612e6), '650 MB')
  assert.equal(roomText(951e6), '1.0 GB')
  assert.equal(roomText(1.21e9), '1.3 GB')
})
