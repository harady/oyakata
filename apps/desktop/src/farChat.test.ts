// Conversations of sessions on another machine (src/main/chatWatch.ts and farChat.ts), with a
// stand-in for the worker there. e2e/far-host.e2e.mjs does it with the real one, on Linux.

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { chatMachineReached, codexInfoOf, readConversation, readToolDetail, refreshChatFolders, setStartFarWorker, unwatchAllChats, watchChat } = await import('./main/chatWatch.ts')
const { machineOfConversation, noteFarConversations } = await import('./main/farConversations.ts')
const { serveChatImage, chatImageFile, setChatImageFolder } = await import('./main/chatImages.ts')
const { eachLine, FAR_ANSWER } = await import('./shared/farJobs.ts')
const { farChatLink, startFarChat } = await import('./main/farChat.ts')
type FarProgram = import('./main/farParts.ts').FarProgram
type Request = import('./main/chatWorker.ts').ChatWorkerRequest

const box = { kind: 'ssh', name: 'box' } as const
const ID = '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a11'
const wait = (ms = 20) => new Promise((done) => setTimeout(done, ms))

/** The worker there: what it was asked, and a way to have it say something. */
function standIn() {
  const input = new PassThrough()
  const output = new PassThrough()
  const asked: Request[] = []
  let end: (e: { code: number | null }) => void = () => {}
  const program: FarProgram = { input, output, errors: new PassThrough(), ended: new Promise((done) => (end = done)), stop: () => end({ code: null }) }
  input.on('data', eachLine((line) => asked.push(JSON.parse(line))))
  const say = (m: unknown): void => void output.write(`\n${FAR_ANSWER}${JSON.stringify(m)}\n`)
  return { program, asked, say, cut: () => end({ code: 255 }) }
}

test('a line in many pieces is read whole, a letter cut in two too', () => {
  const got: string[] = []
  const read = eachLine((line) => got.push(line))
  const bytes = Buffer.from('one é\ntwo\n\nthree')
  for (const byte of bytes) read(Buffer.from([byte]))
  assert.deepEqual(got, ['one é', 'two', ''])
  read(Buffer.from(' ends\nfour\n'))
  assert.deepEqual(got.slice(3), ['three ends', 'four'])
})

test('the worker there is told its folder, its name here and where the agents keep their files', async () => {
  const s = standIn()
  let command: string[] = []
  startFarChat((c) => ((command = c), s.program), { helper: ['node', 'far.js'], data: '/home/me/.oyakata/data/1' }, box, { CODEX_HOME: '/opt/codex', SECRET: 'x' })
  await wait()
  assert.deepEqual(command, ['node', 'far.js', 'chat'])
  assert.deepEqual(s.asked, [{ images: '/home/me/.oyakata/data/1/chat-images', machine: 'ssh:box', homes: { CODEX_HOME: '/opt/codex' } }])
})

test('a conversation is on the machine its session is on', () => {
  noteFarConversations([{ cwd: 'ssh://box/home/me/app', vendorSessionId: ID }, { cwd: '/home/me/app', vendorSessionId: 'here' }, { cwd: 'other://x/y', vendorSessionId: 'unknown' }])
  assert.deepEqual(machineOfConversation(ID), box)
  assert.equal(machineOfConversation('here'), null)
  assert.equal(machineOfConversation('unknown'), null)
  assert.deepEqual(machineOfConversation('new', 'wsl://Ubuntu/home/me'), { kind: 'wsl', name: 'Ubuntu' })
  noteFarConversations([])
})

test('a chat there is followed there, goes on after a cut from where it got to, and waits while the machine is away', async () => {
  const started: ReturnType<typeof standIn>[] = []
  let there = false
  setStartFarWorker((machine) => {
    assert.deepEqual(machine, box)
    if (!there) return null
    const s = standIn()
    started.push(s)
    return s.program
  })
  const got: unknown[] = []
  watchChat('page', 'claude', ID, (entries, reset, at) => got.push([entries, reset, at]), 0, () => 'ssh://box/home/me/app')
  assert.deepEqual(await readToolDetail('claude', ID, ['t1']), [])
  assert.equal(started.length, 0)

  there = true
  chatMachineReached(box)
  await wait()
  const [first] = started
  const watch = first!.asked[0] as Extract<Request, { kind: 'watch' }>
  assert.deepEqual([watch.kind, watch.vendorSessionId, watch.from, watch.folder], ['watch', ID, 0, '/home/me/app'])
  first!.program.output.push('Welcome!\n')
  first!.say({ kind: 'entries', key: 'page', gen: watch.gen, entries: [{ kind: 'user', text: 'hi' }], reset: true, at: 120, caughtUp: true })
  await wait()
  assert.deepEqual(got, [[[{ kind: 'user', text: 'hi' }], true, 120]])
  assert.equal(first!.asked[1]?.kind, 'taken')

  const detail = readToolDetail('claude', ID, ['t1'])
  await wait()
  const ask = first!.asked[2] as Extract<Request, { kind: 'detail' }>
  assert.deepEqual([ask.kind, ask.toolIds], ['detail', ['t1']])
  first!.cut()
  assert.deepEqual(await detail, [])
  // Whatever starts the worker again, the chat is followed on.
  const other = readToolDetail('claude', ID, ['t2'])
  await wait()
  assert.equal(started.length, 2)
  const again = started[1]!.asked[0] as Extract<Request, { kind: 'watch' }>
  assert.deepEqual([again.kind, again.from, again.gen], ['watch', 120, watch.gen])

  started[1]!.say({ kind: 'reply', id: (started[1]!.asked[1] as { id: number }).id, result: [] })
  await other
  await wait(1100)
  assert.deepEqual([started.length, started[1]!.asked.length], [2, 2])

  const whole = readConversation('claude', ID)
  await wait()
  const read = started[1]!.asked[2] as Extract<Request, { kind: 'read' }>
  started[1]!.say({ kind: 'reply', id: read.id, result: { entries: [], path: '/home/me/.claude/x.jsonl' } })
  assert.deepEqual(await whole, { entries: [], path: null })
  unwatchAllChats()
  await wait()
  assert.equal(started[1]!.asked.at(-1)?.kind, 'unwatch')
  started[1]!.cut()
  await wait()
})

test('of the images a machine names, only its own are taken', async () => {
  const s = standIn()
  const got: unknown[] = []
  farChatLink(s.program, box, { message: (m) => got.push(m), stopped: () => {} })
  const own = 'oyakata-image://far/ssh%3Abox/chat/a.png'
  const data = 'data:image/png;base64,AAAA'
  const result = (images: unknown[]) => ({ kind: 'reply', id: 1, result: [{ kind: 'tool-result', images }] })
  s.say(result([own, 'oyakata-image://chat/a.png', 'oyakata-image://far/ssh%3Aother/chat/a.png', 'https://example.com/a.png', 7, data]))
  await wait()
  assert.deepEqual(got, [result([own, data])])
})

test('the model of a Codex conversation on another machine is read there', async () => {
  const s = standIn()
  setStartFarWorker(() => s.program)
  const thread = '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a77'
  noteFarConversations([{ cwd: 'ssh://codex-box/home/me/app', vendorSessionId: thread }])
  const info = codexInfoOf(thread)
  chatMachineReached({ kind: 'ssh', name: 'codex-box' })
  await wait()
  const ask = s.asked.find((r) => r.kind === 'info') as Extract<Request, { kind: 'info' }>
  assert.equal(ask.vendorSessionId, thread)
  s.say({ kind: 'reply', id: ask.id, result: { model: 'a-model' } })
  assert.deepEqual(await info, { model: 'a-model' })
})

test('a chat opened over and over waits, also when the worker starts for something else', async () => {
  const s = standIn()
  let there = false
  setStartFarWorker(() => (there ? s.program : null))
  for (let i = 0; i < 11; i++) watchChat('again', 'claude', ID, () => {}, 0, () => 'ssh://box/home/me/app')
  there = true
  chatMachineReached(box)
  void readToolDetail('claude', ID, ['t1'])
  await wait()
  assert.deepEqual(s.asked.map((r) => r.kind), ['detail'])
  await wait(1100)
  assert.deepEqual(s.asked.map((r) => r.kind), ['detail', 'watch'])
  unwatchAllChats()
  s.cut()
  await wait()
})

test('an image there is fetched once, when it is shown, and only from a machine whose chats are read', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-far-images-'))
  setChatImageFolder(folder)
  const png = Buffer.from('not much of a picture')
  let fetched = 0
  let s: ReturnType<typeof standIn> | undefined
  setStartFarWorker(() => (s = standIn()).program)
  chatMachineReached(box)
  try {
    const url = 'oyakata-image://far/ssh%3Abox/codex/0b6b4bd8-3a41/ig_1.JPG'
    const answering = setInterval(() => {
      for (const r of s?.asked.splice(0) ?? []) if (r.kind === 'image') s!.say({ kind: 'reply', id: r.id, result: (fetched++, r.address === 'oyakata-image://codex/0b6b4bd8-3a41/ig_1.JPG' ? png.toString('base64') : null) })
    }, 5)
    const answers = await Promise.all([serveChatImage(url), serveChatImage(url)])
    for (const r of answers) assert.deepEqual([r.status, r.headers.get('content-type'), Buffer.from(await r.arrayBuffer())], [200, 'image/jpeg', png])
    assert.equal((await serveChatImage(url)).status, 200)
    assert.equal(fetched, 1)
    assert.equal(chatImageFile(url), join(folder, readdirSync(folder)[0]!))
    assert.equal((await serveChatImage('oyakata-image://far/ssh%3Abox/chat/none.png')).status, 404)
    assert.equal((await serveChatImage('oyakata-image://far/ssh%3Aother/chat/none.png')).status, 404)
    assert.equal(fetched, 2)
    clearInterval(answering)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  refreshChatFolders()
})
