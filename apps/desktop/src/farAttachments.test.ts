// Files given to an agent on another machine (src/main/farAttachments.ts): which are sent, under
// what name, and what is told when one cannot be.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { FAR_FILE_MAX_BYTES } from './shared/api.ts'

loadAsBuilt()
const { farFileName, filesThere } = await import('./main/farAttachments.ts')

test('a file keeps its name there, but for what is more than a name', () => {
  assert.equal(farFileName('/tmp/report.pdf'), 'report.pdf')
  assert.equal(farFileName('/tmp/売上 2026年.xlsx'), '売上-2026年.xlsx')
  assert.equal(farFileName(`/tmp/it's $(here) & "there".txt`), 'it-s-here-there-.txt')
  assert.equal(farFileName('/tmp/-rf'), 'rf')
  assert.equal(farFileName('/tmp/.env'), 'env')
  assert.equal(farFileName('/tmp/$$$'), 'file')
  const long = farFileName(`/tmp/${'長'.repeat(120)}.txt`)
  assert.ok(Buffer.byteLength(long) <= 200 && long.endsWith('長.txt'))
})

test('each file gets its path there, and an image the message holds stays', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-given-'))
  try {
    const [text, picture, large] = ['a b.txt', 'shot.png', 'large.png'].map((name) => join(folder, name))
    for (const file of [text!, picture!, large!]) writeFileSync(file, 'words')
    const put: string[] = []
    const send = async (_path: string, name: string, bytes: number) => (put.push(`${name} ${bytes}`), `/there/${name}`)
    const given = [{ path: text!, image: false }, { path: picture!, image: true }, { path: large!, image: true }]
    assert.deepEqual(await filesThere(given, (path) => path === picture, send, false), {
      ok: true,
      attachments: [{ path: '/there/a-b.txt', image: false }, { path: picture, image: true }, { path: '/there/large.png', image: false }],
    })
    assert.deepEqual(put, ['a-b.txt 5', 'large.png 5'])

    // An agent that opens pictures itself is told which they are.
    assert.deepEqual(await filesThere(given, () => false, send, true), {
      ok: true,
      attachments: [{ path: '/there/a-b.txt', image: false }, { path: '/there/shot.png', image: true }, { path: '/there/large.png', image: true }],
    })

    // One that cannot go, and none is sent.
    put.length = 0
    mkdirSync(join(folder, 'sub'))
    assert.deepEqual(await filesThere([given[0]!, { path: join(folder, 'sub'), image: false }], () => false, send, false), { ok: false, problem: 'folder', name: 'sub' })
    assert.deepEqual(await filesThere([given[0]!, { path: join(folder, 'none'), image: false }], () => false, send, false), { ok: false, problem: 'gone', name: 'none' })
    truncateSync(large!, FAR_FILE_MAX_BYTES + 1)
    assert.deepEqual(await filesThere([given[0]!, given[2]!], () => false, send, false), { ok: false, problem: 'large', name: 'large.png' })
    assert.deepEqual(put, [])
    assert.deepEqual(await filesThere([given[0]!], () => false, () => Promise.reject(new Error('no answer')), false), { ok: false, problem: 'send', name: 'a b.txt' })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
