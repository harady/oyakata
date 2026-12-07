// The licenses written beside the app when it is built (scripts/thirdPartyNotices.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { noticeOf, noticesText, packageDirOf, runtimePackageDirs } from '../scripts/thirdPartyNotices.ts'

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A folder of packages laid out as pnpm lays them out: each in the store, its own dependencies beside it. */
function store(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-notices-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pkg = (dir: string, meta: object, files: Record<string, string> = {}) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(meta))
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    return dir
  }
  return { root, pkg }
}

test('a bundled module belongs to the package it came from, however deep in the store', () => {
  assert.equal(packageDirOf('/repo/node_modules/.pnpm/mermaid@12.3.0/node_modules/mermaid/dist/mermaid.core.mjs'), '/repo/node_modules/.pnpm/mermaid@12.3.0/node_modules/mermaid')
  assert.equal(packageDirOf('C:\\repo\\node_modules\\@xterm\\xterm\\lib\\xterm.mjs'), 'C:/repo/node_modules/@xterm/xterm')
  assert.equal(packageDirOf('/repo/node_modules/@xterm/xterm/css/xterm.css?inline'), '/repo/node_modules/@xterm/xterm')
})

test('the app’s own code and virtual modules belong to no package', () => {
  assert.equal(packageDirOf('/repo/apps/desktop/src/renderer/src/chat.tsx'), null)
  assert.equal(packageDirOf('/repo/packages/core/src/about.ts'), null)
  assert.equal(packageDirOf('\0commonjsHelpers.js'), null)
  assert.equal(packageDirOf('\0/repo/node_modules/a/index.js?commonjs-proxy'), null)
})

test('a package’s license and notice files are all kept, and nothing else', (t) => {
  const { root, pkg } = store(t)
  const dir = pkg(join(root, 'a'), { name: 'a', version: '1.0.0', license: 'MIT', repository: { url: 'git+https://example.com/a.git' } }, {
    'LICENSE.md': 'MIT License\r\n\r\nCopyright (c) A\r\n',
    'ThirdPartyNotices.txt': 'It includes b.',
    'README.md': 'Not a license.',
    'licensed.js': 'Not a license either.',
  })
  const notice = noticeOf(dir)
  assert.deepEqual(notice.texts, ['MIT License\n\nCopyright (c) A', 'It includes b.'])
  assert.equal(notice.home, 'https://example.com/a.git')
})

test('the runtime packages are the app’s dependencies and theirs, found as Node finds them', (t) => {
  const { root, pkg } = store(t)
  const pnpm = join(root, 'node_modules', '.pnpm')
  const app = pkg(join(root, 'app'), { dependencies: { a: '1' } })
  // An optional dependency not installed (another system's) is left out.
  const a = pkg(join(pnpm, 'a@1', 'node_modules', 'a'), { name: 'a', version: '1', dependencies: { b: '1' }, optionalDependencies: { gone: '1' } })
  const b = pkg(join(pnpm, 'b@1', 'node_modules', 'b'), { name: 'b', version: '1' })
  // As pnpm links them: the app's dependency in its own node_modules, a's beside a.
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(a, join(app, 'node_modules', 'a'), 'junction')
  symlinkSync(b, join(pnpm, 'a@1', 'node_modules', 'b'), 'junction')
  const found = runtimePackageDirs(app).map((d) => d.replace(/\\/g, '/'))
  assert.deepEqual(found, [realpathSync(a), realpathSync(b)].map((d) => d.replace(/\\/g, '/')))
})

test('a dependency that is not installed stops the build', (t) => {
  const { root, pkg } = store(t)
  const app = pkg(join(root, 'app'), { dependencies: { missing: '1' } })
  assert.throws(() => runtimePackageDirs(app), /missing/)
})

test('the file lists each package once, by name, after the notes kept by hand', () => {
  const text = noticesText('# Third-party notices\r\n\r\nIcons.\r\n', [
    { name: 'zeta', version: '2.0.0', license: 'MIT', home: '', texts: ['Copyright Z'], author: '' },
    { name: 'alpha', version: '1.0.0', license: 'ISC', home: 'https://example.com/alpha', texts: [], author: 'Al' },
    { name: 'zeta', version: '2.0.0', license: 'MIT', home: '', texts: ['Copyright Z'], author: '' },
  ])
  assert.ok(text.startsWith('# Third-party notices\n\nIcons.\n\n## The packages in the app'))
  assert.equal(text.split('zeta 2.0.0').length, 2)
  assert.ok(text.indexOf('alpha 1.0.0') < text.indexOf('zeta 2.0.0'))
  assert.match(text, /alpha 1\.0\.0\nLicense: ISC\nhttps:\/\/example\.com\/alpha\n\nThe package has no license file\. Its package\.json names the ISC license, by Al\./)
  assert.ok(!text.includes('\r'))
})

test('every package the app loads at run time names its license', () => {
  const unnamed = runtimePackageDirs(appDir).map(noticeOf).filter((n) => !n.license && !n.texts.length).map((n) => n.name)
  assert.deepEqual(unnamed, [])
})
