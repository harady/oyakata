// What each system's package holds (`files` in electron-builder.yml), as electron-builder's own
// reading of its config and matching of its files decide it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fromBuilder = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
const builderDir = dirname(fromBuilder.resolve('app-builder-lib'))
const matching = fromBuilder(join(builderDir, 'fileMatcher.js'))
const { doMergeConfigs } = fromBuilder(join(builderDir, 'util/config/config.js'))

type System = 'win' | 'mac' | 'linux'
/** `${platform}` in the config: the system the package is built on, which is always its own. */
const platforms = { win: 'win32', mac: 'darwin', linux: 'linux' }

/** The config as electron-builder has it when it picks the files, and what it fills in there. */
function setUp(system: System, arch: string) {
  const config = doMergeConfigs([load(readFileSync(join(appDir, 'electron-builder.yml'), 'utf8'))])
  const expand = (pattern: string) => pattern.replaceAll('${arch}', arch).replaceAll('${platform}', platforms[system])
  const packager = { config, projectDir: appDir, buildResourcesDir: config.directories.buildResources, debugLogger: { isEnabled: false } }
  return { config, expand, packager }
}

/** Which of these, named from the app's folder, a package takes besides its node_modules. */
function packed(system: System, entries: { name: string; folder?: boolean }[]): string[] {
  const { config, expand, packager } = setUp(system, 'x64')
  const matchers = matching.getMainFileMatchers(appDir, appDir, expand, config[system], { info: packager }, join(appDir, config.directories.output), false)
  const filters = matchers.map((matcher: { isEmpty(): boolean; containsOnlyIgnore(): boolean; prependPattern(pattern: string): void; createFilter(): unknown }) => {
    // As AppFileWalker does: a list that only leaves files out is taken to start from every file.
    if (matcher.isEmpty() || matcher.containsOnlyIgnore()) matcher.prependPattern('**/*')
    return matcher.createFilter()
  }) as ((path: string, stat: object) => boolean)[]
  return entries.filter(({ name, folder }) => filters.some((filter) => filter(join(appDir, name), { isDirectory: () => folder === true }))).map(({ name }) => name)
}

test('a package holds the built app only, and none of what it is built from', () => {
  const built = ['package.json', 'out/main/index.js', 'out/main/oyakata.exe', 'out/main/oyakata-pace.exe', 'out/renderer/index.html', 'out/renderer/assets/index.css']
  // Beside the app instead (extraFiles, extraResources).
  const notices = 'out/THIRD-PARTY-NOTICES.txt'
  // Everything else in the app's folder, whatever it holds by now.
  const others = readdirSync(appDir, { withFileTypes: true })
    .filter(({ name }) => name !== 'out' && name !== 'package.json')
    .map((entry) => ({ name: entry.name, folder: entry.isDirectory() }))
  assert.ok(others.some(({ name }) => name === 'src') && others.some(({ name }) => name === 'e2e'))
  for (const system of ['win', 'mac', 'linux'] as const) {
    assert.deepEqual(packed(system, [...built, notices, 'src/main/index.ts'].map((name) => ({ name }))), built, system)
    assert.deepEqual(packed(system, others), [], system)
  }
})

const ready = ['darwin-arm64/pty.node', 'darwin-arm64/spawn-helper', 'darwin-x64/pty.node', 'win32-arm64/conpty.node', 'win32-x64/conpty.node', 'win32-x64/conpty/OpenConsole.exe']
const terminalFiles = [
  'package.json',
  'lib/index.js',
  'build/Release/pty.node',
  'third_party/conpty/1.0/win10-x64/OpenConsole.exe',
  ...ready.map((file) => `prebuilds/${file}`),
]

/** What of the terminal library a package takes. */
function packedTerminal(system: System, arch: string): string[] {
  const { config, expand, packager } = setUp(system, arch)
  const { patterns } = matching.getNodeModuleFileMatcher(appDir, appDir, expand, config[system], packager)
  const source = join(appDir, 'node-pty')
  const filter = new matching.FileMatcher(source, source, expand, patterns).createFilter()
  return terminalFiles.filter((file) => filter(join(source, file), { moduleFullFilePath: join('node_modules', 'node-pty', file), isDirectory: () => false }))
}

const always = ['package.json', 'lib/index.js', 'build/Release/pty.node']

test('a package holds the ready-made parts of its own system and processor only', () => {
  assert.deepEqual(packedTerminal('win', 'x64'), [...always, 'prebuilds/win32-x64/conpty.node', 'prebuilds/win32-x64/conpty/OpenConsole.exe'])
  assert.deepEqual(packedTerminal('win', 'arm64'), [...always, 'prebuilds/win32-arm64/conpty.node'])
  assert.deepEqual(packedTerminal('mac', 'arm64'), [...always, 'prebuilds/darwin-arm64/pty.node', 'prebuilds/darwin-arm64/spawn-helper'])
  assert.deepEqual(packedTerminal('mac', 'x64'), [...always, 'prebuilds/darwin-x64/pty.node'])
  assert.deepEqual(packedTerminal('linux', 'x64'), always)
})
