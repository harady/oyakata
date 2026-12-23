import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pruneUpdateCache, updateCacheFolder, versionOfInstaller } from './main/updateCache.ts'

function cacheWith(fileName: string): string {
  const cache = mkdtempSync(join(tmpdir(), 'update-cache-'))
  mkdirSync(join(cache, 'pending'))
  writeFileSync(join(cache, 'pending', fileName), 'installer')
  writeFileSync(join(cache, 'pending', 'update-info.json'), JSON.stringify({ fileName, sha512: 'x' }))
  writeFileSync(join(cache, 'installer.exe'), 'installer')
  writeFileSync(join(cache, 'current.blockmap'), 'blocks')
  return cache
}

test('the installer of the running version is removed; the copy updates are made against and the block map stay', () => {
  const cache = cacheWith('Oyakata-Setup-0.1.28.exe')
  assert.equal(pruneUpdateCache(cache, '0.1.28'), true)
  assert.equal(existsSync(join(cache, 'pending')), false)
  assert.equal(existsSync(join(cache, 'installer.exe')), true)
  assert.equal(existsSync(join(cache, 'current.blockmap')), true)
})

test('the installer of an earlier version is removed too', () => {
  const cache = cacheWith('Oyakata-Setup-0.1.27.exe')
  assert.equal(pruneUpdateCache(cache, '0.1.28'), true)
  assert.equal(existsSync(join(cache, 'pending')), false)
})

test('a later version waiting to be installed is kept', () => {
  const cache = cacheWith('Oyakata-Setup-0.1.29.exe')
  assert.equal(pruneUpdateCache(cache, '0.1.28'), false)
  assert.equal(existsSync(join(cache, 'pending', 'Oyakata-Setup-0.1.29.exe')), true)
  assert.equal(existsSync(join(cache, 'installer.exe')), true)
})

test('nothing is removed when the cache says nothing readable', () => {
  const cache = mkdtempSync(join(tmpdir(), 'update-cache-'))
  writeFileSync(join(cache, 'installer.exe'), 'installer')
  assert.equal(pruneUpdateCache(cache, '0.1.28'), false)
  assert.equal(existsSync(join(cache, 'installer.exe')), true)
  mkdirSync(join(cache, 'pending'))
  writeFileSync(join(cache, 'pending', 'update-info.json'), '{"fileName":"installer"}')
  assert.equal(pruneUpdateCache(cache, '0.1.28'), false)
  assert.equal(existsSync(join(cache, 'installer.exe')), true)
})

test('the version is read from the names of the installers', () => {
  assert.equal(versionOfInstaller('Oyakata-Setup-0.1.28.exe'), '0.1.28')
  assert.equal(versionOfInstaller('Oyakata-0.1.28-x86_64.AppImage'), '0.1.28')
  assert.equal(versionOfInstaller('Oyakata-Setup-0.1.28-arm64.exe'), '0.1.28')
  assert.equal(versionOfInstaller('installer'), null)
})

test('the cache folder is where electron-updater keeps it', () => {
  assert.equal(updateCacheFolder('win32', { LOCALAPPDATA: 'C:\\L' }, 'C:\\H').replace(/\\/g, '/'), 'C:/L/oyakata-updater')
  assert.equal(updateCacheFolder('linux', {}, '/home/a').replace(/\\/g, '/'), '/home/a/.cache/oyakata-updater')
  assert.equal(updateCacheFolder('linux', { XDG_CACHE_HOME: '/c' }, '/home/a').replace(/\\/g, '/'), '/c/oyakata-updater')
  assert.equal(updateCacheFolder('darwin', {}, '/Users/a').replace(/\\/g, '/'), '/Users/a/Library/Caches/oyakata-updater')
})
