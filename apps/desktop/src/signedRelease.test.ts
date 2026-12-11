// The parts of a Windows release signed through SignPath (release.yml) that run in the build:
// the hook that carries the NSIS uninstaller to the signing and back
// (scripts/signpathUninstaller.cjs), and the update files made again for the signed installer
// (scripts/signedInstaller.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { relay } = createRequire(import.meta.url)('../scripts/signpathUninstaller.cjs') as {
  relay: (file: string, env: Record<string, string | undefined>) => string
}
const { updateInfo } = (await import(new URL('../scripts/signedInstaller.mjs', import.meta.url).href)) as {
  updateInfo: (text: string, info: { name: string; sha512: string; size: number; blockMapSize?: number }) => string
}

test('the uninstaller is kept for signing, then replaced by the signed one; other files are left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signpath-'))
  try {
    const uninstaller = join(dir, 'Oyakata-Setup-1.0.0__uninstaller.exe')
    const app = join(dir, 'Oyakata.exe')
    writeFileSync(uninstaller, 'unsigned')
    writeFileSync(app, 'app')
    const exportTo = join(dir, 'out', 'uninstaller.exe')
    assert.equal(relay(app, { OYAKATA_WIN_UNINSTALLER_EXPORT: exportTo }), 'left')
    assert.equal(relay(uninstaller, {}), 'left')
    assert.equal(relay(uninstaller, { OYAKATA_WIN_UNINSTALLER_EXPORT: exportTo }), 'exported')
    assert.equal(readFileSync(exportTo, 'utf8'), 'unsigned')

    const signed = join(dir, 'signed.exe')
    writeFileSync(signed, 'signed')
    assert.equal(relay(uninstaller, { OYAKATA_WIN_UNINSTALLER_SIGNED: signed, OYAKATA_WIN_UNINSTALLER_EXPORT: exportTo }), 'signed')
    assert.equal(readFileSync(uninstaller, 'utf8'), 'signed')
    assert.throws(() => relay(uninstaller, { OYAKATA_WIN_UNINSTALLER_SIGNED: join(dir, 'missing.exe') }), /No signed uninstaller/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const latest = `version: 1.0.0
files:
  - url: Oyakata-Setup-1.0.0.exe
    sha512: OLD==
    size: 100
path: Oyakata-Setup-1.0.0.exe
sha512: OLD==
releaseDate: '2026-12-16T00:00:00.000Z'
`

test('latest.yml takes the signed installer’s hash and size, everything else kept', () => {
  const text = updateInfo(latest, { name: 'Oyakata-Setup-1.0.0.exe', sha512: 'NEW==', size: 120 })
  assert.equal(text, latest.replaceAll('OLD==', 'NEW==').replace('size: 100', 'size: 120'))
  const withMap = updateInfo(latest.replace('    size: 100\n', '    size: 100\n    blockMapSize: 7\n'), { name: 'Oyakata-Setup-1.0.0.exe', sha512: 'NEW==', size: 120, blockMapSize: 9 })
  assert.match(withMap, /^ {4}blockMapSize: 9$/m)
})

test('latest.yml for another installer is refused', () => {
  assert.throws(() => updateInfo(latest, { name: 'Oyakata-Setup-1.0.1.exe', sha512: 'NEW==', size: 1 }), /not Oyakata-Setup-1.0.1.exe|does not list/)
  assert.throws(() => updateInfo('version: 1.0.0\nfiles: []\n', { name: 'Oyakata-Setup-1.0.0.exe', sha512: 'NEW==', size: 1 }), /does not list/)
})
