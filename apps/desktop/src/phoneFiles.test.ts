// What a phone reads of a session's folder: never outside it (also through a link), never a secret.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { MOBILE_FILE_TEXT_BYTES } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const files = (): Promise<typeof import('./main/phoneFiles.ts')> => import('./main/phoneFiles.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-phone-files-'))
const root = join(base, 'work')
const outside = join(base, 'outside')
mkdirSync(join(root, 'src'), { recursive: true })
mkdirSync(join(root, '.ssh'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(root, 'README.md'), '# Hello\n')
writeFileSync(join(root, 'src', 'main.ts'), 'export const a = 1\n')
writeFileSync(join(root, '.env'), 'TOKEN=secret\n')
writeFileSync(join(root, '.env.example'), 'TOKEN=\n')
writeFileSync(join(root, '.ssh', 'config'), 'Host x\n')
writeFileSync(join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]))
writeFileSync(join(root, 'sjis.txt'), Buffer.from([0x82, 0xa0, 0x82, 0xa2]))
writeFileSync(join(root, 'dot.png'), Buffer.from([137, 80, 78, 71]))
writeFileSync(join(outside, 'secret.txt'), 'outside')

function link(t: TestContext, target: string, path: string, type: 'junction' | 'file'): boolean {
  try {
    symlinkSync(target, path, type)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e
    t.skip('this computer does not let a test make a symbolic link')
    return false
  }
}

test('a folder lists folders first, without secrets and the git folder', async () => {
  const { phoneFolder } = await files()
  mkdirSync(join(root, '.git'), { recursive: true })
  const top = await phoneFolder(root, '')
  assert.deepEqual(top?.entries.map((e) => e.name), ['src', '.env.example', 'bin.dat', 'dot.png', 'README.md', 'sjis.txt'].sort((a, b) => (a === 'src' ? -1 : b === 'src' ? 1 : a.localeCompare(b))))
  assert.equal(top?.entries[0]?.name, 'src')
  assert.equal(top?.entries[0]?.folder, true)
  const names = top?.entries.map((e) => e.name) ?? []
  assert.ok(names.includes('.env.example') && names.includes('README.md'))
  assert.ok(!names.includes('.env') && !names.includes('.ssh') && !names.includes('.git'))
  assert.deepEqual((await phoneFolder(root, 'src'))?.entries, [{ name: 'main.ts', folder: false }])
})

test('what is not inside the folder, or is a secret, is not listed', async () => {
  const { phoneFolder } = await files()
  assert.equal(await phoneFolder(root, '..'), null)
  assert.equal(await phoneFolder(root, 'nothing'), null)
  assert.equal(await phoneFolder(root, '.ssh'), null)
  assert.equal(await phoneFolder(root, 'README.md'), null, 'a file is not a folder')
})

test('a link that leads outside is neither listed nor followed', async (t) => {
  const { phoneFolder, phoneFile } = await files()
  if (!link(t, outside, join(root, 'out'), 'junction')) return
  assert.ok(!(await phoneFolder(root, ''))?.entries.some((e) => e.name === 'out'))
  assert.equal(await phoneFolder(root, 'out'), null)
  assert.deepEqual(await phoneFile(root, 'out/secret.txt'), { kind: 'none', why: 'missing' })
})

test('a link to a secret in the folder does not give the secret', async (t) => {
  const { phoneFile } = await files()
  if (!link(t, join(root, '.env'), join(root, 'innocent.txt'), 'file')) return
  assert.deepEqual(await phoneFile(root, 'innocent.txt'), { kind: 'none', why: 'hidden' })
})

test('a file is read as text, a secret is not', async () => {
  const { phoneFile } = await files()
  assert.deepEqual(await phoneFile(root, 'src/main.ts'), { kind: 'text', text: 'export const a = 1\n', size: 19 })
  assert.deepEqual(await phoneFile(root, '.env'), { kind: 'none', why: 'hidden' })
  assert.deepEqual(await phoneFile(root, '.ssh/config'), { kind: 'none', why: 'hidden' })
  assert.deepEqual(await phoneFile(root, '../outside/secret.txt'), { kind: 'none', why: 'missing' })
  assert.deepEqual(await phoneFile(root, 'src'), { kind: 'none', why: 'missing' })
})

test('what is not text is said so, a picture is given as it is', async () => {
  const { phoneFile } = await files()
  assert.deepEqual(await phoneFile(root, 'bin.dat'), { kind: 'none', why: 'binary' })
  assert.deepEqual(await phoneFile(root, 'sjis.txt'), { kind: 'none', why: 'binary' })
  assert.deepEqual(await phoneFile(root, 'dot.png'), { kind: 'image', mime: 'image/png', data: Buffer.from([137, 80, 78, 71]).toString('base64') })
})

test('a long file is given from its start, cut between characters', async () => {
  const { phoneFile } = await files()
  // Three-byte characters, so the limit falls inside one.
  const text = 'あ'.repeat(Math.ceil(MOBILE_FILE_TEXT_BYTES / 3) + 10)
  writeFileSync(join(root, 'long.txt'), text)
  const answer = await phoneFile(root, 'long.txt')
  assert.equal(answer.kind, 'text')
  if (answer.kind !== 'text') return
  assert.equal(answer.cut, true)
  assert.equal(answer.size, Buffer.byteLength(text))
  assert.ok(answer.text.length > 0 && answer.text.length * 3 <= MOBILE_FILE_TEXT_BYTES && /^あ+$/.test(answer.text))
})

test('a folder of the computer, not of a session, is not read when it is not a full path', async () => {
  const { phoneFolder } = await files()
  assert.equal(await phoneFolder('relative/folder', ''), null)
})

after(() => rmSync(base, { recursive: true, force: true }))
