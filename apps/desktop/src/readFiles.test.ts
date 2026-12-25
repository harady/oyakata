// What is read of a session's folder, by code with nothing of Electron's in it: only inside a
// session's folder (also through a link), a large folder and what is not text among them.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { asSessionNames, setSessionFolders } = await import('./main/changes.ts')
const { documentImage, folderEntries, folderStatus, localImage, namedFile, readImageFile, readOutsideImage, readOutsideText, readTextFile, replyImage, searchFolderText, sessionImage } = await import('./main/readFiles.ts')
const { filesWithText, findFileContents, findFileContentsIn, foldersElsewhere } = await import('./main/folderSearch.ts')
const { diskOnce, LeadsElsewhere, realPlace } = await import('./main/drivePath.ts')
const { noteShown, unwatchShown, watchShown } = await import('./main/shownFolders.ts')
const { heldWhile } = await import('./main/folderHold.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-read-files-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const root = join(base, 'work')
const outside = join(base, 'outside')
for (const folder of [join(root, 'src'), join(root, '.git'), join(root, 'many'), outside]) mkdirSync(folder, { recursive: true })
writeFileSync(join(root, 'README.md'), '\uFEFF# Hello\n')
writeFileSync(join(root, 'src', 'main.ts'), 'export const word = 1\n')
writeFileSync(join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]))
writeFileSync(join(root, 'sjis.txt'), Buffer.from([0x82, 0xa0, 0x82, 0xa2]))
writeFileSync(join(root, 'large.log'), Buffer.alloc(5 * 1024 * 1024 + 1, 97))
writeFileSync(join(root, 'dot.png'), Buffer.from([137, 80, 78, 71]))
writeFileSync(join(outside, 'secret.txt'), 'word outside\n')
writeFileSync(join(outside, 'secret.png'), 'png')
setSessionFolders([root])

function link(t: TestContext, target: string, path: string, type: 'junction' | 'file'): boolean {
  try {
    symlinkSync(target, path, type)
    return true
  } catch {
    t.diagnostic(`No ${type} link can be made here`)
    return false
  }
}

test('a folder lists its folders first, without git’s own', async () => {
  const top = await folderEntries(root, '')
  assert.deepEqual(top?.entries.filter((e) => !e.link).map((e) => e.name), ['many', 'src', 'bin.dat', 'dot.png', 'large.log', 'README.md', 'sjis.txt'])
  assert.deepEqual((await folderEntries(root, 'src'))?.entries, [{ name: 'main.ts', folder: false }])
})

test('nothing outside a session’s folder is read', async () => {
  assert.equal(await folderEntries(outside, ''), null)
  assert.equal(await folderEntries(root, '../outside'), null)
  assert.deepEqual(await readTextFile(join(outside, 'secret.txt')), { error: 'outside' })
  assert.deepEqual(await readTextFile(join(root, '..', 'outside', 'secret.txt')), { error: 'outside' })
  assert.equal(await searchFolderText(outside, '', 'word'), null)
  assert.equal(await documentImage(join(root, 'README.md'), '../outside/secret.png'), null)
})

test('a link is shown and never followed out of the folder', async (t) => {
  if (link(t, outside, join(root, 'way out'), 'junction')) {
    assert.deepEqual((await folderEntries(root, ''))?.entries.find((e) => e.name === 'way out'), { name: 'way out', folder: false, link: true })
    assert.equal(await folderEntries(root, 'way out'), null)
    assert.deepEqual(await readTextFile(join(root, 'way out', 'secret.txt')), { error: 'outside' })
    assert.equal(await documentImage(join(root, 'README.md'), 'way out/secret.png'), null)
    assert.deepEqual((await searchFolderText(root, '', 'outside'))?.matches, [])
  }
  if (link(t, join(outside, 'secret.txt'), join(root, 'src', 'other.txt'), 'file')) {
    assert.deepEqual(await readTextFile(join(root, 'src', 'other.txt')), { error: 'outside' })
  }
})

test('a file is given as text, or why it is not', async () => {
  const read = await readTextFile(join(root, 'README.md'))
  assert.ok('text' in read)
  assert.deepEqual([read.text, read.bom], ['# Hello\n', true])
  assert.deepEqual(await readTextFile(join(root, 'bin.dat')), { error: 'binary' })
  assert.deepEqual(await readTextFile(join(root, 'sjis.txt')), { error: 'encoding' })
  assert.deepEqual(await readTextFile(join(root, 'large.log')), { error: 'large' })
  assert.deepEqual(await readTextFile(join(root, 'src')), { error: 'unreadable' })
  assert.deepEqual(await readTextFile(join(root, 'gone.txt')), { error: 'unreadable' })
})

test('a folder of more files than are shown says so', async () => {
  for (let i = 0; i < 4; i++) writeFileSync(join(root, 'many', `${i}.txt`), '')
  const many = await folderEntries(root, 'many', 3)
  assert.equal(many?.entries.length, 3)
  assert.equal(many?.more, true)
  assert.equal((await folderEntries(root, 'many', 4))?.more, undefined)
})

test('a search names the file, the line and the column; an image comes with its document', async () => {
  const found = await searchFolderText(root, 'src', 'word')
  assert.deepEqual(found?.matches.map((m) => [m.path, m.relative, m.line, m.column]), [[join(root, 'src', 'main.ts'), 'main.ts', 1, 14]])
  assert.match((await documentImage(join(root, 'README.md'), 'dot.png')) ?? '', /^data:image\/png;base64,/)
})

test('a file a session names is found in its folder only', async () => {
  assert.equal(await namedFile('src/main.ts', root), join(root, 'src', 'main.ts'))
  assert.equal(await namedFile(join(root, 'README.md'), root), join(root, 'README.md'))
  for (const not of ['src', 'gone.ts', '../outside/secret.txt', join(outside, 'secret.txt'), '~/.bashrc', '', null]) assert.equal(await namedFile(not, root), null, String(not))
  assert.equal(await namedFile('secret.txt', outside), null)
  // From a document in a folder inside it: beside it, above it, and never out of the session's folder.
  assert.equal(await namedFile('main.ts', join(root, 'src')), join(root, 'src', 'main.ts'))
  assert.equal(await namedFile('../README.md', join(root, 'src')), join(root, 'README.md'))
  assert.equal(await namedFile('../../outside/secret.txt', join(root, 'src')), null)
  // There, whether or not it can be shown as text.
  assert.equal(await namedFile('large.log', root), join(root, 'large.log'))
  assert.match((await sessionImage(join(root, 'dot.png'))) ?? '', /^data:image\/png;base64,/)
  assert.equal(await sessionImage(join(outside, 'secret.png')), null)
})

test('a picture a reply names is read only from inside its session’s folder, when it is one', async (t) => {
  const header = (width: number, height: number) => {
    const bytes = Buffer.alloc(33)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(bytes)
    bytes.write('IHDR', 12)
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    return bytes
  }
  mkdirSync(join(root, 'my shots'), { recursive: true })
  for (const at of [join(root, 'my shots', 'a b.png'), join(outside, 'real.png')]) writeFileSync(at, header(20, 10))
  for (const named of ['my shots/a b.png', join(root, 'my shots', 'a b.png')]) assert.match((await replyImage(named, root)) ?? '', /^data:image\/png;base64,/, named)
  // Out of the folder, by its path, by going up or through a link; on another computer; not there; no session's folder.
  const refused: [unknown, unknown][] = [[join(outside, 'real.png'), root], ['../outside/real.png', root], ['\\\\server\\share\\real.png', root], ['//server/share/real.png', root], ['gone.png', root], ['real.png', outside], ['real.png', undefined], [null, root]]
  if (link(t, outside, join(root, 'shots out'), 'junction')) refused.push(['shots out/real.png', root])
  // Not a picture by its name or by what is in it, too large a file, too many pixels declared.
  writeFileSync(join(root, 'words.png'), 'not a picture')
  writeFileSync(join(root, 'huge.png'), header(100_000, 100_000))
  writeFileSync(join(root, 'heavy.png'), Buffer.concat([header(20, 10), Buffer.alloc(8 * 1024 * 1024)]))
  refused.push(['README.md', root], ['words.png', root], ['huge.png', root], ['heavy.png', root])
  for (const [path, cwd] of refused) assert.equal(await replyImage(path, cwd), null, String(path))
})

test('an image is given to show with its time, not again while it is the same, or why it is not', async (t) => {
  const image = join(root, 'dot.png')
  const read = await readImageFile(image)
  assert.ok('url' in read && read.mtimeMs)
  assert.match(read.url ?? '', /^data:image\/png;base64,/)
  assert.deepEqual(await readImageFile(image, read.mtimeMs), {})
  assert.deepEqual(await readImageFile(join(outside, 'secret.png')), { error: 'outside' })
  assert.deepEqual(await readImageFile(join(root, 'gone.png')), { error: 'unreadable' })
  assert.deepEqual(await readImageFile(join(root, 'README.md')), { error: 'unreadable' })
  writeFileSync(join(root, 'large.gif'), Buffer.alloc(8 * 1024 * 1024 + 1))
  assert.deepEqual(await readImageFile(join(root, 'large.gif')), { error: 'large' })
  if (link(t, outside, join(root, 'pictures out'), 'junction')) assert.deepEqual(await readImageFile(join(root, 'pictures out', 'secret.png')), { error: 'outside' })
})

test('an image outside the folders is given when it is asked for, by what is in it too', async (t) => {
  const put = (name: string, data: string | Buffer) => { writeFileSync(join(outside, name), data); return join(outside, name) }
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0])
  const shown = async (path: unknown) => { const got = await readOutsideImage(path); return 'error' in got ? got.error : got.url!.slice(5, got.url!.indexOf(';')) }
  assert.equal(await shown(put('a.png', png)), 'image/png')
  assert.equal(await shown(put('a.gif', 'GIF89a......')), 'image/gif')
  assert.equal(await shown(put('a.jpg', Buffer.from([255, 216, 255, 224]))), 'image/jpeg')
  assert.equal(await shown(put('a.webp', 'RIFF....WEBPVP8 ')), 'image/webp')
  assert.equal(await shown(put('a.svg', '\ufeff<?xml version="1.0"?>\n<!-- one --><!-- two -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg xmlns="http://www.w3.org/2000/svg"/>')), 'image/svg+xml')
  // A picture under another picture's ending is one all the same.
  assert.equal(await shown(put('gif.png', 'GIF89a......')), 'image/png')
  // Named as an image, and none by what is in it; a name of no image; not there, a folder, or no local path.
  for (const path of [put('text.png', 'a password'), put('text.svg', 'a password <svg>'), put('page.svg', '<html><svg></svg></html>'), join(outside, 'secret.txt'), join(outside, 'gone.png'), outside, 'a.png', '//server/share/a.png', '\\\\server\\share\\a.png', null]) {
    assert.equal(await shown(path), 'unreadable', String(path))
  }
  assert.equal(await shown(put('large.png', Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]))), 'large')
  if (link(t, join(outside, 'secret.txt'), join(outside, 'linked.png'), 'file')) assert.equal(await shown(join(outside, 'linked.png')), 'unreadable')
})

test('a text file outside the folders is given to read when it is asked for, and no other', async (t) => {
  const put = (name: string, data: string | Buffer) => { writeFileSync(join(outside, name), data); return join(outside, name) }
  const why = async (...ask: Parameters<typeof readOutsideText>) => { const got = await readOutsideText(...ask); return 'error' in got ? got.error : 'same' in got ? 'same' : got.text }
  const plan = put('plan.md', '\uFEFF# Plan\n')
  const real = realpathSync.native(plan)
  const first = await readOutsideText(plan)
  assert.ok('stamp' in first)
  const { stamp } = first
  assert.deepEqual(first, { path: plan, real, stamp, text: '# Plan\n' })
  // The one shown is not read again until it is written to; where it leads is looked at each time.
  assert.equal(await why(plan, undefined, real, stamp), 'same')
  assert.equal(await why(plan, undefined, join(outside, 'other.md'), stamp), 'moved')
  // As a chat names it: from the session's folder.
  assert.deepEqual(await readOutsideText('../outside/plan.md', root), { path: plan, real, stamp, text: '# Plan\n' })
  assert.equal(await why(put('bin.txt', Buffer.from([1, 0]))), 'binary')
  assert.equal(await why(put('sjis.txt', Buffer.from([0x82, 0xa0]))), 'encoding')
  assert.equal(await why(put('large.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 97))), 'large')
  assert.equal(await why(put('.env', 'KEY=1')), 'hidden')
  for (const path of [outside, join(outside, 'gone.txt'), 'plan.md', '//server/share/a.txt', '\\\\server\\share\\a.txt', null]) assert.equal(await why(path), 'unreadable', String(path))
  // Where it led when it was asked for is where it must lead still.
  assert.equal(await why(plan, undefined, real), '# Plan\n')
  assert.equal(await why(plan, undefined, join(outside, 'other.md')), 'moved')
  put('plan.md', '# Plan, longer\n')
  assert.equal(await why(plan, undefined, real, stamp), '# Plan, longer\n')
  if (process.platform === 'win32') {
    writeFileSync(plan + ':more', 'more')
    assert.equal(await why(plan + ':more'), 'unreadable')
  }
  if (link(t, join(outside, '.env'), join(outside, 'notes.md'), 'file')) assert.equal(await why(join(outside, 'notes.md')), 'hidden')
})

test('a change in a listed folder is told, until it is not watched', async () => {
  let told = 0
  const until = async (n: number): Promise<boolean> => {
    for (let i = 0; i < 100 && told < n; i++) await new Promise((r) => setTimeout(r, 50))
    return told >= n
  }
  assert.equal(watchShown(root, () => told++), true)
  noteShown(root, 'src')
  await new Promise((r) => setTimeout(r, 100))
  writeFileSync(join(root, 'src', 'new.ts'), '')
  assert.ok(await until(1))
  writeFileSync(join(root, 'top.txt'), '')
  assert.ok(await until(2))
  unwatchShown(root)
  const before = told
  writeFileSync(join(root, 'late.txt'), '')
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(told, before)
  assert.equal(watchShown(join(base, 'gone'), () => told++), false)
})

test('while a branch is put in a checkout its changes are kept back, and told once as it ends, even when it fails', async (t) => {
  const held = join(root, 'held')
  mkdirSync(join(held, 'inner'), { recursive: true })
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  let top = 0
  let inner = 0
  assert.ok(watchShown(held, () => top++) && watchShown(join(held, 'inner'), () => inner++))
  t.after(() => [held, join(held, 'inner')].forEach(unwatchShown))
  await heldWhile(held, async () => {
    for (let i = 0; i < 4; i++) {
      writeFileSync(join(held, 'inner', `${i}.txt`), 'x')
      await wait(200)
    }
    assert.deepEqual([top, inner], [0, 0], 'nothing is told half way')
  })
  assert.deepEqual([top, inner], [1, 1], 'both are told as it ends')
  await assert.rejects(heldWhile(held, async () => { throw new Error('refused') }), /refused/)
  assert.deepEqual([top, inner], [2, 2], 'one that failed is over too')
  await heldWhile(join(root, 'another'), async () => {
    writeFileSync(join(held, 'inner', 'later.txt'), 'x')
    for (const end = Date.now() + 8000; Date.now() < end && inner < 3; await wait(50));
  })
  assert.ok(inner >= 3, 'another checkout keeps nothing of this one back')
})

test('outside git there is nothing to say of the files', async () => {
  const plain = join(base, 'plain')
  mkdirSync(plain)
  setSessionFolders([root, plain])
  assert.equal(await folderStatus(plain), null)
})

test('nothing of Electron’s is loaded by it, nor by what it loads', () => {
  const seen = new Set<string>()
  const look = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(text, /^import (?!type).*from 'electron'/m, file)
    for (const [, from] of text.matchAll(/^(?:import|export) (?!type).*from '(\.[^']+)'/gm)) look(join(file, '..', from!.endsWith('.ts') ? from! : `${from}.ts`))
  }
  look(join(import.meta.dirname, 'main', 'readFiles.ts'))
  assert.ok(seen.size > 3)
})

test('a link in the folder to another computer reads as outside it', { skip: process.platform !== 'win32' }, async (t) => {
  // Refused where it leads, so nothing need be there.
  for (const name of ['far.txt', 'far.png']) {
    try {
      symlinkSync(`\\\\127.0.0.1\\oyakata-none\\${name}`, join(root, name), 'file')
    } catch {
      return t.diagnostic('No file link can be made here')
    }
  }
  assert.deepEqual(await readTextFile(join(root, 'far.txt')), { error: 'outside' })
  assert.deepEqual(await readImageFile(join(root, 'far.png')), { error: 'outside' })
  assert.equal(await localImage(join(root, 'far.png')), null)
  // Nor is one asked where it is, to name a file in it as its session would.
  symlinkSync('\\\\127.0.0.1\\oyakata-none\\folder', join(outside, 'far'), 'dir')
  await assert.rejects(realPlace(join(outside, 'far')), LeadsElsewhere)
  assert.equal(await asSessionNames(join(outside, 'far', 'a.txt')), join(outside, 'far', 'a.txt'))
})

test('an image the chat names is shown also under another picture’s ending, and nothing else is', async () => {
  const at = (name: string) => join(outside, name)
  writeFileSync(at('photo.png'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]))
  writeFileSync(at('notes.png'), 'not a picture')
  writeFileSync(at('notes.svg'), '<p>not a drawing</p>')
  assert.match((await localImage(at('photo.png')))!, /^data:image\/png;base64,/)
  assert.equal(await localImage(at('notes.png')), null)
  assert.equal(await localImage(at('notes.svg')), null)
  assert.equal(await localImage('//other/share/photo.png'), null)
  assert.equal(await localImage(undefined), null)
})

test('words are found in the folder’s files, and not through a link that leads out', async (t) => {
  mkdirSync(join(root, 'deep', 'er'), { recursive: true })
  for (const name of ['one.txt', 'two.txt']) writeFileSync(join(root, 'deep', 'er', name), 'a findable line\n')
  writeFileSync(join(outside, 'three.txt'), 'a findable line\n')
  link(t, outside, join(root, 'deep', 'out'), 'junction')
  const found = await findFileContents(root, 'findable')
  assert.deepEqual(found.matches.map((m) => m.path).sort(), ['deep/er/one.txt', 'deep/er/two.txt'])
})

test('in a repository git finds the files: new ones too, ignored ones not, whatever its grep is set to', async (t) => {
  const repo = join(root, 'repo')
  mkdirSync(join(repo, 'src'), { recursive: true })
  const run = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' })
  run('init', '-q')
  run('config', 'grep.patternType', 'perl')
  run('config', 'grep.fullName', 'true')
  const put = (name: string, text: string | Buffer) => writeFileSync(join(repo, name), text)
  put('.gitignore', 'ignored.txt\n')
  put('src/kept.ts', '\n\tconst a = Call[0].b(1)\n')
  put('src/gone.ts', 'call[0].b(\n')
  mkdirSync(join(repo, 'moved'))
  put('moved/away.ts', 'nothing here\n')
  run('add', '.')
  put('src/new.ts', 'call[0].b(2)\n')
  put('src/other.ts', 'callX0Yb(\n')
  put('src/été.md', 'Une clé ÉTÉ, 設定の一覧\n')
  put('ignored.txt', 'call[0].b(\n')
  put('data.bin', Buffer.from('call[0].b(\0'))
  rmSync(join(repo, 'src', 'gone.ts'))
  rmSync(join(repo, 'moved'), { recursive: true })
  mkdirSync(join(outside, 'moved'))
  writeFileSync(join(outside, 'moved', 'away.ts'), 'call[0].b(\n')
  link(t, join(outside, 'moved'), join(repo, 'moved'), 'junction')
  t.after(() => setSessionFolders([root]))
  setSessionFolders([root, repo, join(repo, 'src')])
  const at = async (words: string, folder = repo) => (await findFileContents(folder, words)).matches.map((m) => `${m.path}:${m.line}:${m.column}`).sort()
  assert.deepEqual(await at('CALL[0].b('), ['src/kept.ts:2:12', 'src/new.ts:1:1'])
  assert.deepEqual(await at('call[0].b(', join(repo, 'src')), ['kept.ts:2:12', 'new.ts:1:1'])
  assert.deepEqual(await at('été'), ['src/été.md:1:9'])
  assert.deepEqual(await at('設定'), ['src/été.md:1:14'])
  assert.deepEqual(await findFileContents(repo, 'nowhere to be found'), { matches: [], partial: false })
  const files = async (words: string, look = {}) => {
    const { files, looked } = await filesWithText(realpathSync(repo), words, look)
    assert.equal(looked, true)
    return files.filter((f) => f !== 'moved/away.ts').sort()
  }
  assert.deepEqual(await files('call', { wholeWord: true }), ['src/kept.ts', 'src/new.ts'])
  assert.deepEqual(await files('Call', { matchCase: true, wholeWord: true }), ['src/kept.ts'])
  assert.deepEqual(await files('-e'), [])
  mkdirSync(join(repo, 'lots'))
  for (let i = 0; i < 3000; i++) put(`lots/one-of-many-files-${i}.txt`, 'a very common word\n')
  const some = await filesWithText(realpathSync(repo), 'common word', { enough: 200 })
  assert.ok(some.more && some.files.length >= 200 && some.files.every((f) => existsSync(join(repo, f))), `${some.more} ${some.files.length}`)
  const common = await findFileContents(repo, 'common word')
  assert.deepEqual([common.matches.length, common.partial], [100, true])
  assert.equal((await filesWithText(realpathSync(repo), 'common word')).files.length, 3000)
})

test('a window has one search at a time: the one before ends', async (t) => {
  const repo = join(root, 'searched')
  t.after(() => setSessionFolders([root]))
  setSessionFolders([root, repo])
  mkdirSync(repo)
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe' })
  writeFileSync(join(repo, 'a.ts'), 'first word\nsecond word\n')
  const lines = (found: { matches: { line: number }[]; partial: boolean }) => ({ lines: found.matches.map((m) => m.line), partial: found.partial })
  const [before, latest, elsewhere] = await Promise.all([
    findFileContentsIn(1, repo, 'first'), findFileContentsIn(1, repo, 'second'), findFileContentsIn(2, repo, 'first'),
  ])
  assert.deepEqual(lines(before), { lines: [], partial: true })
  assert.deepEqual(lines(latest), { lines: [2], partial: false })
  assert.deepEqual(lines(elsewhere), { lines: [1], partial: false }, 'another window keeps its own')
  assert.deepEqual(lines(await findFileContentsIn(1, repo, 'first')), { lines: [1], partial: false }, 'one after it has ended is whole')
})

test('upper and lower case, whole words and regular expressions are told apart, with git and without', async (t) => {
  const plain = join(root, 'plain')
  const repo = join(root, 'looked')
  t.after(() => setSessionFolders([root]))
  setSessionFolders([root, plain, repo])
  for (const folder of [plain, repo]) {
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.ts'), 'const total = 1;\r\nconst Total = 2;\r\nsubtotal(3) // x\r\n')
    writeFileSync(join(folder, 'b.ts'), `${'a'.repeat(40)}!\n`)
  }
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe' })
  for (const folder of [plain, repo]) {
    const at = async (words: string, look = {}) => (await findFileContents(folder, words, look)).matches.map((m) => `${m.line}:${m.column}:${m.text}`)
    assert.deepEqual(await at('total'), ['1:7:total', '2:7:Total', '3:4:total'])
    assert.deepEqual(await at('total', { matchCase: true }), ['1:7:total', '3:4:total'])
    assert.deepEqual(await at('total', { wholeWord: true }), ['1:7:total', '2:7:Total'])
    assert.deepEqual(await at('total', { wholeWord: true, matchCase: true }), ['1:7:total'])
    assert.deepEqual(await at('\\d;$', { regex: true }), ['1:15:1;', '2:15:2;'])
    assert.deepEqual(await at('t|total\\(', { regex: true, wholeWord: true }), [])
    assert.deepEqual(await at('Total(?= =)', { regex: true, matchCase: true }), ['2:7:Total'])
    assert.deepEqual(await at('z*', { regex: true }), [])
    assert.deepEqual(await findFileContents(folder, 'total(', { regex: true }), { matches: [], partial: false, badPattern: true })
    assert.deepEqual(await at('total(3)'), ['3:4:total(3)'])
  }
  // One that would take for ever is given up, and the app goes on meanwhile.
  let beats = 0
  const beat = setInterval(() => beats++, 20)
  const from = Date.now()
  const slow = await findFileContents(plain, '(a+)+$', { regex: true })
  clearInterval(beat)
  assert.equal(slow.partial, true)
  assert.ok(Date.now() - from < 8000 && beats > 50, `${Date.now() - from} ms, ${beats} beats`)
})

test('git is not sent into a folder that leads to another computer', { skip: process.platform !== 'win32' }, async (t) => {
  const repo = join(root, 'far-repo')
  mkdirSync(join(repo, 'a', 'b'), { recursive: true })
  writeFileSync(join(repo, 'a', 'b', 'one.txt'), 'findable\n')
  writeFileSync(join(repo, 'two.txt'), 'findable\n')
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe' })
  execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'pipe' })
  rmSync(join(repo, 'a'), { recursive: true })
  try {
    symlinkSync('\\\\127.0.0.1\\oyakata-none\\a', join(repo, 'a'), 'dir')
  } catch {
    return t.diagnostic('No folder link can be made here')
  }
  assert.deepEqual(await foldersElsewhere(realpathSync(repo), diskOnce()), ['a/b'])
  assert.deepEqual(await filesWithText(realpathSync(repo), 'findable'), { files: ['two.txt'], looked: true })
})

test('a file named by where the folder really is is found in a folder opened through a link', async (t) => {
  const real = join(realpathSync(base), 'linked')
  mkdirSync(join(real, 'src'), { recursive: true })
  writeFileSync(join(real, 'src', 'a.txt'), 'here\n')
  writeFileSync(join(real, 'top.txt'), 'top\n')
  const opened = join(base, 'opened')
  if (!link(t, real, opened, 'junction')) return
  t.after(() => setSessionFolders([root]))
  setSessionFolders([root, opened])
  const file = join(real, 'src', 'a.txt')
  assert.deepEqual(await readTextFile(file), { error: 'outside' })
  assert.equal(await asSessionNames(file), join(opened, 'src', 'a.txt'))
  assert.equal((await readTextFile(await asSessionNames(file)) as { text: string }).text, 'here\n')
  assert.equal(await asSessionNames(join(real, 'top.txt')), join(opened, 'top.txt'))
  // Of one session's folder: another session's is not taken in its place.
  assert.equal(await asSessionNames(file, opened), join(opened, 'src', 'a.txt'))
  assert.equal(await asSessionNames(file, root), file)
  // One already named so, and one in no session's folder, stay as they are.
  assert.equal(await asSessionNames(join(opened, 'top.txt')), join(opened, 'top.txt'))
  assert.equal(await asSessionNames(join(outside, 'secret.txt')), join(outside, 'secret.txt'))
  assert.equal(await asSessionNames(join(outside, 'gone', 'a.txt')), join(outside, 'gone', 'a.txt'))
})
