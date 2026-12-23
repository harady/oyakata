import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLinks, LeadsElsewhere, onItsDrive, realInside, realPlace, realPlaceSync } from './main/drivePath.ts'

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

/** A disk where what is asked of it is noted. `links`: where each leads. */
function pretend(links: Record<string, string>) {
  const asked: string[] = []
  return {
    asked,
    link: async (path: string) => {
      asked.push(path)
      return links[path.toLowerCase()] ?? null
    },
    real: async (path: string) => {
      asked.push(path)
      return drives(path)
    },
  }
}

test('a link to another computer is found before anything is asked of that computer', windows, async () => {
  for (const [links, path] of [
    [{ 'c:\\app\\away': '\\\\other\\share' }, 'C:\\app\\away\\deep\\a.txt'],
    [{ 'c:\\app\\near': 'C:\\between', 'c:\\between\\far': '\\\\?\\UNC\\other\\share' }, 'C:\\app\\near\\far\\a.txt'],
    [{ 'c:\\app\\a.png': '\\\\other\\share\\a.png' }, 'C:\\app\\a.png'],
    [{ 'y:\\app\\away': '\\\\server\\else' }, 'Y:\\app\\away\\a.txt'],
  ] as [Record<string, string>, string][]) {
    const disk = pretend(links)
    await assert.rejects(checkLinks(path, null, disk), LeadsElsewhere, path)
    assert.deepEqual(disk.asked.filter((at) => at.startsWith('\\\\')), [], path)
  }
})

test('links on this computer, and those to the share of the drive itself, are gone along', windows, async () => {
  const disk = pretend({ 'c:\\app\\up': '..\\real', 'c:\\real\\b': '\\\\?\\C:\\c', 'y:\\app\\own': '\\\\server\\share\\team\\lib' })
  await checkLinks('C:\\app\\up\\b\\a.txt', null, disk)
  assert.deepEqual(disk.asked.at(-1), 'C:\\c\\a.txt')
  await checkLinks('Y:\\app\\own\\a.txt', null, disk)
  assert.deepEqual(disk.asked.at(-1), 'Y:\\lib\\a.txt')
})

test('a disk of this computer connected in a folder is a folder', windows, async () => {
  const disk = pretend({ 'c:\\app\\disk': '\\\\?\\Volume{01234567-89ab-cdef-0123-456789abcdef}\\' })
  await checkLinks('C:\\app\\disk\\a.txt', null, disk)
  assert.equal(disk.asked.at(-1), 'C:\\app\\disk\\a.txt')
})

test('a chosen folder may be on another computer: a link in it to there is fine, one to another is not', windows, async () => {
  const top = { given: 'C:\\nas', real: '\\\\other\\share\\app' }
  const disk = pretend({ '\\\\other\\share\\app\\in': '\\\\other\\share\\app\\src', '\\\\other\\share\\app\\out': '\\\\third\\share' })
  await checkLinks('C:\\nas\\in\\a.txt', top, disk)
  assert.deepEqual(disk.asked, ['\\\\other\\share\\app\\in', '\\\\other\\share\\app\\src', '\\\\other\\share\\app\\src\\a.txt'])
  await assert.rejects(checkLinks('C:\\nas\\out\\a.txt', top, disk), LeadsElsewhere)
  assert.ok(!disk.asked.some((at) => at.startsWith('\\\\third')))
})

test('links that go round end', windows, async () => {
  await assert.rejects(checkLinks('C:\\a\\x', null, pretend({ 'c:\\a': 'C:\\b', 'c:\\b': 'C:\\a' })), { code: 'ELOOP' })
})

test('a real path is the one the system gives, waited for or not', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'oyakata-real-place-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  mkdirSync(join(base, 'real'))
  writeFileSync(join(base, 'real', 'a.txt'), 'a')
  symlinkSync(join(base, 'real'), join(base, 'link'), 'junction')
  const real = await realpath(join(base, 'real', 'a.txt'))
  assert.equal(await realPlace(join(base, 'link', 'a.txt')), real)
  assert.equal(realPlaceSync(join(base, 'link', 'a.txt')), real)
  assert.deepEqual(await realInside(join(base, 'link'), join(base, 'link', 'a.txt')), [await realpath(join(base, 'real')), real])
  await assert.rejects(realPlace(join(base, 'gone')), { code: 'ENOENT' })
  assert.throws(() => realPlaceSync(join(base, 'gone')), { code: 'ENOENT' })
})
