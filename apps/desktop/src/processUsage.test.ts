import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnHidden } from './shared/hiddenChild.ts'
import { cpuTicks, keyOf, parsePs, parseWindows, readProcessUsage, usageOf, type ListedProcess } from './main/processUsage.ts'

const p = (pid: number, parent: number, bytes: number, cpuMs: number, began?: number): ListedProcess => ({ pid, parent, bytes, cpuMs, ...(began === undefined ? {} : { began }) })

test('a session takes what its process and all under it take', () => {
  const now = [p(10, 1, 100, 1000), p(11, 10, 20, 600), p(12, 11, 3, 50), p(20, 1, 7, 0), p(30, 20, 5, 0)]
  const before = new Map([[keyOf(now[0]!), 800], [keyOf(now[1]!), 600]])
  // 200 of the first, none of the second, all 50 of the one begun since: a quarter of a second on one of two.
  assert.deepEqual(usageOf([10, 20, 99], before, now, 1000, 2), { 10: { bytes: 123, cpu: 0.125 }, 20: { bytes: 12, cpu: 0 } })
})

test('a process older than its parent was started by another that had the number', () => {
  const now = [p(10, 1, 100, 0, 500), p(11, 10, 20, 0, 400), p(12, 10, 3, 0, 600)]
  assert.equal(usageOf([10], new Map(), now, 1000, 1)[10]!.bytes, 103)
})

test('processes that name each other as parent are counted once', () => {
  assert.equal(usageOf([10], new Map(), [p(10, 11, 1, 0), p(11, 10, 2, 0)], 1000, 1)[10]!.bytes, 3)
})

test('the listings are read', () => {
  assert.deepEqual(parsePs('    1     0  1024 00:00:02\n  345     1   512 1-02:03:04\n  346     1  2048   1:05.25\nnot a line\n'), [
    p(1, 0, 1024 * 1024, 2000), p(345, 1, 512 * 1024, 93_784_000), p(346, 1, 2048 * 1024, 65_250),
  ])
  assert.deepEqual(parseWindows('4 0 5 100 7\r\n= 1200\r\n4 0 5 110 9\n8 4 6 1 0'), { before: new Map([['4@5', 7]]), now: [p(4, 0, 110, 9, 5), p(8, 4, 1, 0, 6)], elapsedMs: 1200 })
  assert.equal(parseWindows('nothing'), null)
  assert.equal(cpuTicks('12 (a (b) c) S 1 12 12 0 -1 4 5 0 0 0 30 12 0 0 20'), 42)
  assert.equal(cpuTicks(''), null)
})

test('a busy program under another is found on this computer', { timeout: 60_000 }, async () => {
  const inner = `const keep = Buffer.alloc(150 * 2 ** 20, 1); process.stdout.write('ready'); setInterval(() => { const end = Date.now() + 90; while (Date.now() < end); keep[0]++ }, 100)`
  const child = spawnHidden(process.execPath, ['-e', `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(inner)}], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); c.stdout.pipe(process.stdout); process.stdin.resume(); process.stdin.on('end', () => { c.kill(); process.exit() })`], { stdio: ['pipe', 'pipe', 'ignore'] })
  try {
    await new Promise((ready) => child.stdout!.once('data', ready))
    const used = (await readProcessUsage([child.pid!]))?.[child.pid!]
    assert.ok(used && used.bytes > 150 * 2 ** 20, JSON.stringify(used))
    assert.ok(used.cpu > 0 && used.cpu <= 1, JSON.stringify(used))
  } finally {
    child.stdin!.end()
    await new Promise((ended) => child.once('exit', ended))
  }
})
