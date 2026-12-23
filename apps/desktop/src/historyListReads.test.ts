// A long History list, read a part at a time: the files read for the part before are not read again.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'

const FILES = 1_300

// The history worker, with the files it opens and the folders it looks through counted.
const COUNTING = `
  const { workerData } = require('node:worker_threads')
  const fsp = require('node:fs/promises')
  const open = fsp.open
  fsp.open = (...args) => { Atomics.add(workerData.opened, 0, 1); return open(...args) }
  const readdir = fsp.readdir
  fsp.readdir = (...args) => { Atomics.add(workerData.opened, 1, 1); return readdir(...args) }
  require('node:module').syncBuiltinESMExports()
  import(workerData.url)
`

test('a longer list goes on where the one before stopped, and a refresh reads no file that stayed the same', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-hist-list-'))
  const project = join(dir, 'claude', 'projects', 'product')
  mkdirSync(project, { recursive: true })
  for (let i = 0; i < FILES; i++) {
    const id = `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`
    const at = new Date(Date.UTC(2026, 0, 1) - i * 60_000)
    const file = join(project, `${id}.jsonl`)
    writeFileSync(file, JSON.stringify({ type: 'user', uuid: `u${i}`, sessionId: id, cwd: '/work/product', timestamp: at.toISOString(), message: { role: 'user', content: `Review change ${i}` } }) + '\n')
    utimesSync(file, at, at)
  }
  const opened = new Int32Array(new SharedArrayBuffer(8))
  const worker = new Worker(COUNTING, {
    eval: true,
    workerData: { opened, url: new URL('./main/historyWorker.ts', import.meta.url).href },
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(dir, 'claude'), CODEX_HOME: join(dir, 'codex') },
  })
  let id = 0
  const list = (limit: number, fresh: boolean) => new Promise<{ titles: string[]; more: boolean; opened: number; looked: boolean }>((resolve, reject) => {
    const before = Atomics.load(opened, 0)
    const folders = Atomics.load(opened, 1)
    worker.once('error', reject)
    worker.once('message', ({ result }) => {
      worker.off('error', reject)
      if (!result) return reject(new Error('the worker gave no list'))
      resolve({ titles: result.conversations.map((c: { title: string }) => c.title), more: result.more, opened: Atomics.load(opened, 0) - before, looked: Atomics.load(opened, 1) > folders })
    })
    worker.postMessage({ id: ++id, request: { kind: 'list', limit, fresh, vendors: ['claude'] }, homes: { claude: [], codex: [], conversations: {} } })
  })
  try {
    const titles = Array.from({ length: FILES }, (_, i) => `Review change ${i}`)
    const first = await list(1_100, false)
    assert.deepEqual(first, { titles: titles.slice(0, 1_100), more: true, opened: 1_100, looked: true })
    const longer = await list(1_250, false)
    assert.deepEqual(longer, { titles: titles.slice(0, 1_250), more: true, opened: 150, looked: false })
    const all = await list(1_500, false)
    assert.deepEqual(all, { titles, more: false, opened: 50, looked: false })
    assert.deepEqual(await list(1_500, true), { titles, more: false, opened: 0, looked: true })
  } finally {
    await worker.terminate()
    rmSync(dir, { recursive: true, force: true })
  }
})
