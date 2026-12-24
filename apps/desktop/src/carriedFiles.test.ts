// The files of conversations that came back stay while a session here names them.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const root = mkdtempSync(join(tmpdir(), 'oyakata-carried-'))
after(() => rmSync(root, { recursive: true, force: true }))
loadAsBuilt()
const { dropCarriedFolder, makeCarriedFolder, startCarriedFiles, sweepCarriedFiles } = await import('./main/carriedFiles.ts')

const id = (n: number) => `0a0b0c0d-1111-4111-8111-00000000000${n}`

test('those no session names go, and nothing else', async () => {
  startCarriedFiles(root)
  for (const name of [id(1), id(2), id(3), 'other']) {
    mkdirSync(join(root, name))
    writeFileSync(join(root, name, 'conversation.jsonl'), '{}\n')
  }
  await makeCarriedFolder(id(4))
  await sweepCarriedFiles([
    { cwd: root, carried: join(root, id(1), 'conversation.jsonl') },
    // The file of a session on another machine is there, whatever it is called.
    { cwd: 'ssh://dev-box/app', carried: `/home/me/${id(2)}/conversation.jsonl` },
    { cwd: root },
  ])
  assert.deepEqual(readdirSync(root).sort(), [id(1), id(4), 'other'])
  await dropCarriedFolder(id(4))
  assert.deepEqual(readdirSync(root).sort(), [id(1), 'other'])
})
