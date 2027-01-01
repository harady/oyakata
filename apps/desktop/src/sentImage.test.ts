import { after, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

// The home and the temporary folder are this test's own, beside a folder that is in neither.
const base = mkdtempSync(join(tmpdir(), 'oyakata-sent-image-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const [home, temp, work, other, data, codex, outside] = ['home', 'temp', 'work', 'other', 'data', 'codex', 'outside'].map((name) => {
  const folder = join(base, name)
  mkdirSync(folder)
  return folder
}) as [string, string, string, string, string, string, string]
Object.assign(process.env, { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, CODEX_HOME: codex, GROK_HOME: join(home, '.grok') })

loadAsBuilt()
const { setSessionFolders } = await import('./main/changes.ts')
const { setChatImageFolder } = await import('./main/chatImages.ts')
const { sentImage } = await import('./main/sentImage.ts')
setSessionFolders([work, other])
setChatImageFolder(data)

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}
const put = (folder: string, name: string, bytes: Buffer | string = png(20, 10)): string => {
  writeFileSync(join(folder, name), bytes)
  return join(folder, name)
}
const link = (t: TestContext, target: string, path: string): boolean => {
  try {
    symlinkSync(target, path, 'junction')
    return true
  } catch {
    t.diagnostic('No link can be made here')
    return false
  }
}

test('a picture named by its path is read from the folders of the sessions, the person and the agents', async () => {
  assert.equal(relative(home, homedir()), '', 'the home of this test')
  for (const folder of [work, other, home, temp, data, codex]) assert.match((await sentImage(put(folder, 'a b.png'), work)) ?? '', /^data:image\/png;base64,/, folder)
})

test('one elsewhere, of another machine or through a link that leads out is not', async (t) => {
  const real = put(outside, 'real.png')
  const inWork = put(work, 'real.png')
  const refused: [unknown, unknown][] = [
    [real, work], [join(work, '..', 'outside', 'real.png'), work], [join(work, 'gone.png'), work], [work, work], ['real.png', work], [null, work],
    ['\\\\server\\share\\real.png', work], ['//server/share/real.png', work], [`\\\\?\\${inWork}`, work],
    [inWork, undefined], [inWork, ''], [inWork, outside], [inWork, 'ssh://dev-box/home/dev/work'], [inWork, 'wsl://Ubuntu/home/dev/work'],
  ]
  for (const folder of [work, home]) if (link(t, outside, join(folder, 'out'))) refused.push([join(folder, 'out', 'real.png'), work])
  if (process.platform === 'win32') refused.push([`${inWork}:more.png`, work], [inWork.slice(2), work])
  for (const [path, cwd] of refused) assert.equal(await sentImage(path, cwd), null, `${String(path)} in ${String(cwd)}`)
})

test('only what is a picture by what is in it, of a size the app shows', async () => {
  const refused = [put(work, 'notes.md'), put(work, 'words.png', 'not a picture'), put(work, 'drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'), put(work, 'cut.png', png(20, 10).subarray(0, 12)),
    put(work, 'huge.png', png(100_000, 100_000)), put(work, 'huge.gif', Buffer.from([...Buffer.from('GIF89a'), 255, 255, 255, 255, 0, 0])), put(work, 'heavy.png', Buffer.concat([png(20, 10), Buffer.alloc(8 * 1024 * 1024)]))]
  for (const path of refused) assert.equal(await sentImage(path, work), null, path)
})
