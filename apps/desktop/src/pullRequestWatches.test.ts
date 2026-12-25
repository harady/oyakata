import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PullRequestWatches, headOfOurs, parseWatch, sessionOfWatcher, sessionWatcher, taskOfWatcher, taskWatcher, WATCH_LOOK_MS, WATCHES_PER_BOT, type WatchRead } from './main/pullRequestWatches.ts'

const fail = (run: string) => [{ name: 'test', state: 'fail' as const, link: `https://github.com/o/r/actions/runs/${run}/job/1` }]
const read = (over: Record<string, unknown> = {}): WatchRead => ({
  title: 'A change',
  url: 'https://github.com/o/r/pull/7',
  snapshot: { state: 'open', head: 'h1', checks: [], comments: [], actor: 'me', ...over },
})

function setup() {
  let now = 1_000_000
  const reads: Array<{ root: string; numbers: number[] }> = []
  const woken: Array<{ by: string; text: string }> = []
  const state = { next: new Map<number, WatchRead>(), accept: true, online: true }
  const watches = new PullRequestWatches({
    now: () => now,
    online: () => state.online,
    read: async (root, numbers) => { reads.push({ root, numbers }); return state.next },
    wake: (by, text) => { if (!state.accept) return false; woken.push({ by, text }); return true },
  })
  const file = join(mkdtempSync(join(tmpdir(), 'oyakata-prw-')), 'pr-watches.json')
  watches.restore(file, () => true)
  return { watches, reads, woken, state, file, tick: (ms = WATCH_LOOK_MS) => { now += ms } }
}

test('nothing runs while nothing is watched, and one read serves every pull request of a repository', async () => {
  const { watches, reads, state, tick } = setup()
  await watches.look()
  assert.equal(reads.length, 0)
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  watches.add({ root: '/r', number: 8, by: 'bot_b2' })
  watches.add({ root: '/other', number: 1, by: 'bot_b1' })
  state.next = new Map([[7, read()], [8, read()]])
  tick()
  await watches.look()
  assert.deepEqual(reads.map((r) => [r.root, r.numbers]), [['/r', [7, 8]], ['/other', [1]]])
  watches.stop()
})

test('a bot is woken once for a new failure, with the news fenced, and not again for the same', async () => {
  const { watches, woken, state, tick } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  state.next = new Map([[7, read()]])
  await watches.look()
  assert.equal(woken.length, 0)
  tick()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  await watches.look()
  assert.equal(woken.length, 1)
  assert.equal(woken[0]?.by, 'bot_b1')
  assert.match(woken[0]?.text ?? '', /written by someone else: begin/)
  tick()
  await watches.look()
  assert.equal(woken.length, 1)
  watches.stop()
})

test('it is kept through a restart without telling again', async () => {
  const one = setup()
  one.watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  one.state.next = new Map([[7, read()]])
  await one.watches.look()
  one.tick()
  one.state.next = new Map([[7, read({ checks: fail('2') })]])
  await one.watches.look()
  one.watches.stop()
  const two = setup()
  two.watches.restore(one.file, () => true)
  assert.equal(two.watches.all().length, 1)
  two.state.next = new Map([[7, read({ checks: fail('2') })]])
  await two.watches.look()
  assert.equal(two.woken.length, 0)
  two.watches.stop()
})

test('events close together are one message; a bot that cannot be woken is tried again', async () => {
  const { watches, woken, state, tick } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  state.next = new Map([[7, read()]])
  await watches.look()
  tick()
  state.accept = false
  state.next = new Map([[7, read({ checks: fail('2') })]])
  await watches.look()
  assert.equal(woken.length, 0)
  state.accept = true
  tick()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  await watches.look()
  assert.equal(woken.length, 1)
  watches.stop()
})

test('a merged pull request is told and the watch goes; a watch past its time says so and goes', async () => {
  const { watches, woken, state, tick } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  watches.add({ root: '/r', number: 8, by: 'bot_b1', forMs: 60_000 })
  state.next = new Map([[7, read()], [8, read()]])
  await watches.look()
  tick()
  state.next = new Map([[7, read({ state: 'merged' }), ], [8, read()]])
  await watches.look()
  assert.equal(watches.all().length, 0)
  assert.equal(woken.length, 2)
  assert.match(woken.map((w) => w.text).join('\n'), /was merged/)
  assert.match(woken.map((w) => w.text).join('\n'), /time is up/)
})

test('reads that fail eight times in a row end the watch', async () => {
  const { watches, woken, state, tick } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  state.next = new Map()
  for (let i = 0; i < 8; i++) { tick(); await watches.look() }
  assert.equal(watches.all().length, 0)
  assert.match(woken[0]?.text ?? '', /could not be read/)
})

test('a computer without a network does not end the watches, however long; reads that fail with one do', async () => {
  const { watches, woken, state, tick } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  state.next = new Map([[7, read()]])
  await watches.look()
  state.next = new Map()
  state.online = false
  for (let i = 0; i < 30; i++) { tick(); await watches.look() }
  assert.deepEqual([watches.all().length, woken.length], [1, 0])
  // Back: what came meanwhile is told, and only failures from now on count.
  state.online = true
  tick()
  await watches.look()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  tick()
  await watches.look()
  assert.deepEqual([watches.all().length, woken.length], [1, 1])
  state.next = new Map()
  for (let i = 0; i < 8; i++) { tick(); await watches.look() }
  assert.equal(watches.all().length, 0)
})

test('one bot has a few watches at most; only a bot can watch; removing works', () => {
  const { watches } = setup()
  assert.equal(watches.add({ root: '/r', number: 1, by: 'not a bot!' }).ok, false)
  for (let i = 1; i <= WATCHES_PER_BOT; i++) assert.equal(watches.add({ root: '/r', number: i, by: 'bot_b1' }).ok, true)
  assert.equal(watches.add({ root: '/r', number: 99, by: 'bot_b1' }).ok, false)
  assert.equal(watches.add({ root: '/r', number: 3, by: 'bot_b1' }).ok, true)
  assert.equal(watches.remove('bot_b1', '/r', 3), true)
  assert.equal(watches.remove('bot_b1', '/r', 3), false)
  watches.botRemoved('bot_b1')
  assert.equal(watches.all().length, 0)
  watches.stop()
})

test('a damaged entry is dropped, and what is kept is read back', () => {
  assert.equal(parseWatch({ id: 'x', root: '/r', number: 0, by: 'bot_b1', until: 1 }), null)
  assert.equal(parseWatch('no'), null)
  const w = parseWatch({ id: 'x', root: '/r', number: 7, by: 'bot_b1', until: 5, signals: ['review', 'nonsense'], memory: { started: true, seen: [1, 'a'] } })
  assert.deepEqual(w?.signals, ['review'])
  assert.deepEqual(w?.memory.seen, [1])
  const { watches, file } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).watches.length, 1)
  watches.stop()
})

test('a head this computer does not have is not its own work; a git that cannot answer decides nothing', async () => {
  const head = 'a'.repeat(40)
  const git = (answers: Record<string, { ok: boolean; out: string }>) => async (args: string[]) => answers[args[0]!] ?? { ok: false, out: '' }
  const here = { 'rev-parse': { ok: true, out: 'x' } }
  assert.equal(await headOfOurs(git({ ...here, 'cat-file': { ok: false, out: '' } }), head), false)
  assert.equal(await headOfOurs(git({ ...here, 'cat-file': { ok: true, out: '' }, branch: { ok: true, out: '  feat/x\n' } }), head), true)
  assert.equal(await headOfOurs(git({ ...here, 'cat-file': { ok: true, out: '' }, branch: { ok: true, out: '' } }), head), false)
  assert.equal(await headOfOurs(git({}), head), undefined)
  assert.equal(await headOfOurs(git(here), 'not a commit'), undefined)
})

test('what the asker has just read is the baseline: only what came after is told', async () => {
  const { watches, woken, state, tick } = setup()
  // Asked while a check already fails: that is known, and not told; a new failure is.
  watches.add({ root: '/r', number: 7, by: 'bot_b1', baseline: read({ checks: fail('1') })!.snapshot })
  state.next = new Map([[7, read({ checks: fail('1') })]])
  tick()
  await watches.look()
  assert.equal(woken.length, 0)
  tick()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  await watches.look()
  assert.equal(woken.length, 1)
  watches.stop()
})

test('without a baseline the first look is the baseline, as before', async () => {
  const { watches, woken, state } = setup()
  watches.add({ root: '/r', number: 7, by: 'bot_b1' })
  state.next = new Map([[7, read({ checks: fail('1') })]])
  await watches.look()
  assert.equal(woken.length, 0)
  watches.stop()
})

test('a scheduled task can be watched for: woken as a bot is, and told when its watch is over', async () => {
  let now = 1_000_000
  let next: 'open' | 'merged' = 'open'
  const woken: string[] = []
  const ended: Array<[string, string]> = []
  const watches = new PullRequestWatches({
    now: () => now,
    read: async () => new Map([[7, read({ state: next })]]),
    wake: (by) => { woken.push(by); return true },
    ended: (watch, why) => { ended.push([watch.by, why]) },
  })
  watches.restore(join(mkdtempSync(join(tmpdir(), 'oyakata-prw-')), 'w.json'), () => true)
  assert.equal(taskOfWatcher(taskWatcher('t_1')), 't_1')
  assert.equal(taskOfWatcher('bot_b1'), undefined)
  assert.equal(taskOfWatcher('task:'), undefined)
  assert.equal(taskOfWatcher('task:a b'), undefined)
  assert.equal(watches.add({ root: '/r', number: 7, by: 'someone' }).ok, false)
  assert.equal(watches.add({ root: '/r', number: 7, by: taskWatcher('t_1') }).ok, true)
  await watches.look()
  assert.deepEqual(woken, [])
  next = 'merged'
  now += WATCH_LOOK_MS
  await watches.look()
  assert.deepEqual(woken, ['task:t_1'])
  assert.deepEqual(ended, [['task:t_1', 'ended']])
  assert.equal(watches.all().length, 0)
  watches.stop()
})

test('a watch for a task is kept through a restart only while the task exists', () => {
  const { watches, file } = setup()
  watches.add({ root: '/r', number: 7, by: taskWatcher('t_1') })
  watches.add({ root: '/r', number: 8, by: taskWatcher('t_2') })
  watches.add({ root: '/r', number: 9, by: 'bot_b1' })
  watches.stop()
  const again = setup()
  again.watches.restore(file, (by) => by !== taskWatcher('t_2'))
  assert.deepEqual(again.watches.all().map((w) => w.by).sort(), ['bot_b1', 'task:t_1'])
  again.watches.stop()
})

function sessionSetup(file?: string) {
  let now = 1_000_000
  const said: string[] = []
  const ended: string[] = []
  const state = { next: new Map<number, WatchRead>(), waits: true, alive: true as boolean | undefined }
  const watches = new PullRequestWatches({
    now: () => now,
    read: async () => state.next,
    wake: () => true,
    ended: (w) => ended.push(w.by),
    autoFix: {
      alive: () => state.alive,
      say: async (id, ask) => { if (!state.waits) return false; said.push(`${id}:${ask.kind}`); return true },
    },
  })
  const kept = file ?? join(mkdtempSync(join(tmpdir(), 'oyakata-prw-')), 'pr-watches.json')
  watches.restore(kept, () => true)
  return { watches, said, ended, state, file: kept, tick: () => { now += WATCH_LOOK_MS } }
}

test('auto-fix for a session: asked only once it went, so a busy agent is asked again at the next look', async () => {
  const { watches, said, state, tick } = sessionSetup()
  watches.watchSession('s_1', '/r', 7)
  watches.watchSession('s_1', '/r', 7)
  assert.deepEqual(watches.sessionIds(), ['s_1'])
  state.next = new Map([[7, read()]])
  await watches.look()
  tick()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  state.waits = false
  await watches.look()
  assert.equal(said.length, 0)
  state.waits = true
  tick()
  await watches.look()
  assert.deepEqual(said, ['s_1:checks'])
  tick()
  await watches.look()
  assert.equal(said.length, 1)
  watches.stop()
})

test('auto-fix for a session goes on after a restart with its count, and ends with the pull request', async () => {
  const first = sessionSetup()
  first.watches.watchSession('s_1', '/r', 7)
  first.state.next = new Map([[7, read()]])
  await first.watches.look()
  first.tick()
  first.state.next = new Map([[7, read({ checks: fail('2') })]])
  await first.watches.look()
  first.watches.stop()
  const second = sessionSetup(first.file)
  assert.deepEqual(second.watches.sessionIds(), ['s_1'])
  assert.equal(second.watches.all()[0]?.memory.fixWakes, 1)
  second.state.next = new Map([[7, read({ checks: fail('2') })]])
  await second.watches.look()
  assert.equal(second.said.length, 0)
  second.state.next = new Map([[7, read({ state: 'merged' })]])
  await second.watches.look()
  assert.deepEqual(second.ended, ['session:s_1'])
  assert.deepEqual(second.watches.sessionIds(), [])
  second.watches.stop()
})

test('auto-fix for a session stops when it is turned off or the session is gone, and waits while the app does not know its sessions', async () => {
  const { watches, state, ended } = sessionSetup()
  watches.watchSession('s_1', '/r', 7)
  watches.watchSession('s_2', '/r', 8)
  state.alive = undefined
  await watches.look()
  assert.deepEqual(watches.sessionIds(), ['s_1', 's_2'])
  assert.equal(watches.unwatchSession('s_2'), true)
  assert.equal(watches.unwatchSession('s_2'), false)
  state.alive = false
  await watches.look()
  assert.deepEqual(watches.sessionIds(), [])
  assert.deepEqual(ended, ['session:s_1'])
  assert.equal(sessionOfWatcher(sessionWatcher('s_9')), 's_9')
  watches.stop()
})

test('news held because nobody could be woken is told after a restart too', async () => {
  const one = setup()
  one.watches.add({ root: '/r', number: 7, by: taskWatcher('t1') })
  one.state.next = new Map([[7, read()]])
  await one.watches.look()
  one.tick()
  one.state.accept = false
  one.state.next = new Map([[7, read({ state: 'merged' })]])
  await one.watches.look()
  one.watches.stop()
  const two = setup()
  two.watches.restore(one.file, () => true)
  two.state.next = new Map([[7, read({ state: 'merged' })]])
  two.tick(2 * WATCH_LOOK_MS)
  await two.watches.look()
  assert.equal(two.woken.length, 1)
  assert.match(two.woken[0]?.text ?? '', /It was merged/)
  assert.equal(two.watches.all().length, 0)
  two.watches.stop()
})

test('auto-fix for a session asks about a conflict once for a head, also after a restart', async () => {
  const first = sessionSetup()
  first.watches.watchSession('s_1', '/r', 7)
  first.state.next = new Map([[7, read()]])
  await first.watches.look()
  first.tick()
  first.state.next = new Map([[7, read({ mergeable: 'conflict', baseName: 'main' })]])
  await first.watches.look()
  assert.deepEqual(first.said, ['s_1:conflict'])
  first.watches.stop()
  const second = sessionSetup(first.file)
  assert.deepEqual(second.watches.all()[0]?.memory.conflicts, ['h1'])
  second.state.next = new Map([[7, read({ mergeable: 'conflict', baseName: 'main' })]])
  await second.watches.look()
  assert.equal(second.said.length, 0)
  second.tick()
  second.state.next = new Map([[7, read({ head: 'h2', mergeable: 'conflict' })]])
  await second.watches.look()
  assert.deepEqual(second.said, ['s_1:conflict'])
  second.watches.stop()
})

const waitingTask = { id: 't1', cwd: '/r/sub', number: 7, signals: ['checks' as const] }

test('a task whose watch was lost is watched again, from its pull request as it is now', async () => {
  const { watches, woken, state, file, tick } = setup()
  await watches.watchTasksAgain(() => [waitingTask, { id: 't2', cwd: '/none', number: 8 }], async (folder) => (folder === '/r/sub' ? '/r' : null))
  assert.deepEqual(watches.all().map((w) => [w.by, w.root, w.number, w.signals]), [['task:t1', '/r', 7, ['checks']]])
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).watches.length, 1)
  // Failing already: not news.
  state.next = new Map([[7, read({ checks: fail('1') })]])
  await watches.look()
  assert.equal(woken.length, 0)
  tick()
  state.next = new Map([[7, read({ checks: fail('2') })]])
  await watches.look()
  assert.deepEqual(woken.map((w) => w.by), ['task:t1'])
  // Watched already: left as it is.
  const [kept] = watches.all()
  await watches.watchTasksAgain(() => [waitingTask], async () => '/r')
  assert.deepEqual([watches.all().length, watches.all()[0]], [1, kept])
  watches.stop()
})

test('a task changed or removed while its repository is looked for is not watched again', async () => {
  for (const later of [[], [{ ...waitingTask, number: 9 }], [{ ...waitingTask, cwd: '/other' }]]) {
    const { watches } = setup()
    let tasks = [waitingTask]
    await watches.watchTasksAgain(() => tasks, async () => { tasks = later; return '/r' })
    assert.equal(watches.all().length, 0)
    watches.stop()
  }
})

test('one watched again whose pull request is over starts nothing', async () => {
  const over = setup()
  await over.watches.watchTasksAgain(() => [waitingTask], async () => '/r')
  over.state.next = new Map([[7, read({ state: 'merged' })]])
  await over.watches.look()
  assert.deepEqual([over.watches.all().length, over.woken.length], [0, 0])
})

test('one watched again that cannot be read keeps its week through restarts, then ends, saying so', async () => {
  let now = 1_000_000
  const woken: string[] = []
  const ended: string[] = []
  let tasks = [waitingTask]
  const file = join(mkdtempSync(join(tmpdir(), 'oyakata-prw-')), 'pr-watches.json')
  const start = async () => {
    const watches = new PullRequestWatches({
      now: () => now,
      read: async () => new Map(),
      wake: (_by, text) => { woken.push(text); return true },
      ended: (w, why) => { ended.push(`${w.by} ${why}`); tasks = [] },
    })
    watches.restore(file, () => true)
    await watches.watchTasksAgain(() => tasks, async () => '/r')
    for (let i = 0; i < 10; i++) await watches.look()
    watches.stop()
    return watches.all().map((w) => w.until)
  }
  const [until] = await start()
  for (let restart = 0; restart < 2; restart++) {
    now += 2 * 24 * 60 * 60_000
    assert.deepEqual(await start(), [until])
  }
  assert.deepEqual([woken, ended], [[], []])
  now = until!
  assert.deepEqual(await start(), [])
  assert.deepEqual(ended, ['task:t1 expired'])
  assert.equal(woken.length, 1)
  assert.match(woken[0]!, /has ended: its time is up/)
  // Nothing waits any more: the next start begins no new week.
  assert.deepEqual(await start(), [])
})

test('the watches of tasks an earlier version kept begin anew; those of bots go on; reading writes nothing', async () => {
  for (const version of [1, 2]) {
    const { watches, woken, state, file } = setup()
    const memory = { started: true, head: 'h0' }
    const held = [{ kind: 'checks', names: ['old'], links: [] }]
    const text = JSON.stringify({ version, watches: ['task:t1', 'bot_b1'].map((by, i) => ({ id: `w${i}`, root: '/r', number: 7, by, signals: ['checks'], until: i ? 9_000_000 : 1, createdAt: 1, memory, held })) })
    writeFileSync(file, text)
    watches.restore(file, () => true)
    assert.equal(readFileSync(file, 'utf8'), text)
    state.next = new Map([[7, read({ checks: fail('1') })]])
    await watches.look()
    assert.deepEqual([...new Set(woken.map((w) => w.by))], version === 1 ? ['bot_b1'] : ['task:t1', 'bot_b1'])
    assert.equal(watches.all().some((w) => w.by === 'task:t1'), version === 1)
    watches.stop()
  }
})

test('news told is kept as told at once: the app gone before the round is over does not tell it again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-prw-'))
  const file = join(dir, 'pr-watches.json')
  let now = 1_000_000
  let checks: ReturnType<typeof fail> = []
  let hold: Promise<void> | undefined
  const told: string[] = []
  const make = () => {
    const watches = new PullRequestWatches({
      now: () => now,
      read: async (root, numbers) => { if (root === '/slow') await hold; return new Map(numbers.map((n) => [n, read({ checks: root === '/slow' ? [] : checks })])) },
      wake: (by) => { told.push(by); return true },
      autoFix: { alive: () => true, say: async (id) => { told.push(id); return true } },
    })
    watches.restore(file, () => true)
    return watches
  }
  const one = make()
  one.add({ root: '/r', number: 7, by: taskWatcher('t1') })
  one.watchSession('s1', '/r', 8)
  one.add({ root: '/slow', number: 1, by: 'bot_b1' })
  await one.look()
  now += WATCH_LOOK_MS
  checks = fail('2')
  // The next repository does not answer, and the app goes meanwhile.
  let answer = () => {}
  hold = new Promise((done) => { answer = done })
  const round = one.look()
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(told, [taskWatcher('t1'), 's1'])
  one.stop()
  hold = undefined
  const copy = join(dir, 'after.json')
  writeFileSync(copy, readFileSync(file))
  answer()
  await round
  writeFileSync(file, readFileSync(copy))
  now += WATCH_LOOK_MS
  const two = make()
  await two.look()
  assert.deepEqual(told, [taskWatcher('t1'), 's1'])
  two.stop()
})
