// What of the terminal library each system's package holds (`files` in electron-builder.yml),
// as electron-builder's own matching of its files decides it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fromBuilder = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
const matching = fromBuilder(join(dirname(fromBuilder.resolve('app-builder-lib')), 'fileMatcher.js'))
const config = load(readFileSync(join(appDir, 'electron-builder.yml'), 'utf8')) as Record<string, object>

const ready = ['darwin-arm64/pty.node', 'darwin-arm64/spawn-helper', 'darwin-x64/pty.node', 'win32-arm64/conpty.node', 'win32-x64/conpty.node', 'win32-x64/conpty/OpenConsole.exe']
const files = [
  'package.json',
  'lib/index.js',
  'build/Release/pty.node',
  'third_party/conpty/1.0/win10-x64/OpenConsole.exe',
  ...ready.map((file) => `prebuilds/${file}`),
]

function packed(system: 'win' | 'mac' | 'linux', arch: string): string[] {
  const expand = (pattern: string) => pattern.replaceAll('${arch}', arch)
  const { patterns } = matching.getNodeModuleFileMatcher(appDir, appDir, expand, config[system], { config, debugLogger: { isEnabled: false } })
  const source = join(appDir, 'node-pty')
  const filter = new matching.FileMatcher(source, source, expand, patterns).createFilter()
  return files.filter((file) => filter(join(source, file), { moduleFullFilePath: join('node_modules', 'node-pty', file), isDirectory: () => false }))
}

const always = ['package.json', 'lib/index.js', 'build/Release/pty.node']

test('a package holds the ready-made parts of its own system and processor only', () => {
  assert.deepEqual(packed('win', 'x64'), [...always, 'prebuilds/win32-x64/conpty.node', 'prebuilds/win32-x64/conpty/OpenConsole.exe'])
  assert.deepEqual(packed('mac', 'arm64'), [...always, 'prebuilds/darwin-arm64/pty.node', 'prebuilds/darwin-arm64/spawn-helper'])
  assert.deepEqual(packed('mac', 'x64'), [...always, 'prebuilds/darwin-x64/pty.node'])
  assert.deepEqual(packed('linux', 'x64'), always)
})
