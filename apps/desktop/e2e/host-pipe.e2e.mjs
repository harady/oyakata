// End-to-end check of the session host's `pipe` processes: an agent spoken to in JSON lines over
// its standard input and output (as `claude -p --input-format stream-json` is), with no screen.
// Starts the built host (out/main/host.js) on the app's own runtime, as the app does, speaks to
// it as the app does, and runs a stand-in agent that answers each message with a reply and the
// end of its turn. Checks that the host starts it, passes on what it prints and what is written
// to it, tells its status from the stream (working while it answers, waiting once its turn ends,
// waiting again when a turn is stopped), sends what it printed lately to a client that takes it
// up, and ends it, with what it started, when asked.
//
//   pnpm build && node e2e/host-pipe.e2e.mjs

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const hostScript = join(appDir, 'out', 'main', 'host.js')
if (!existsSync(hostScript)) {
  console.error(`No ${hostScript}: run pnpm build first`)
  process.exit(1)
}
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const dataDir = tempFolder('pipe-')

// The stand-in agent: for each user message, part of a reply, then the end of the turn; for an
// interrupt, the answer and an interrupted turn's end. "slow" holds its reply until stopped.
const agent = join(dataDir, 'agent.mjs')
writeFileSync(
  agent,
  `let rest = ''
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', session_id: 'conv-1', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming', session_id: 'conv-1' })
      continue
    }
    if (m.type !== 'user') continue
    const text = m.message.content.map((c) => c.text ?? '').join('')
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_' + text } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'echo: ' + text } } })
    if (text === 'slow') continue
    setTimeout(() => out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', session_id: 'conv-1' }), 300)
  }
})
`,
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}

const token = randomBytes(24).toString('hex')
const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\oyakata-e2e-pipe-${process.pid}` : join(dataDir, 'host.sock')
const host = spawn(electronPath, [hostScript, dataDir], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', OYAKATA_HOST_TOKEN: token, OYAKATA_HOST_PIPE: pipe },
  stdio: ['ignore', 'pipe', 'inherit'],
  windowsHide: true,
})
await new Promise((ok, fail) => {
  const timer = setTimeout(() => fail(new Error('the host did not say it was ready')), 20_000)
  host.stdout.setEncoding('utf8').on('data', (d) => d.includes('ready') && (clearTimeout(timer), ok()))
})

/** A client of the host: what it says, and waiting for something it says. */
function client() {
  const socket = connect(pipe)
  socket.setEncoding('utf8')
  const got = []
  const waiting = []
  let rest = ''
  socket.on('data', (piece) => {
    rest += piece
    let i
    while ((i = rest.indexOf('\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      got.push(m)
      for (const w of [...waiting]) if (w.test(m)) waiting.splice(waiting.indexOf(w), 1), w.ok(m)
    }
  })
  const send = (m) => socket.write(JSON.stringify(m) + '\n')
  const until = (test, what, ms = 10_000) => {
    const seen = got.find(test)
    if (seen) return Promise.resolve(seen)
    return new Promise((ok) => {
      const w = { test, ok }
      waiting.push(w)
      setTimeout(() => {
        if (waiting.includes(w)) waiting.splice(waiting.indexOf(w), 1), ok(null)
      }, ms)
    }).then((m) => {
      if (!m) console.log(`  (no ${what})`)
      return m
    })
  }
  return { socket, got, send, until }
}

const userLine = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '' }) + '\n'
const printed = (c) => c.got.filter((m) => m.t === 'data' || m.t === 'replay').map((m) => m.data).join('')

try {
  const app = client()
  app.send({ t: 'hello', token, protocol: 1 })
  check('the host answers', !!(await app.until((m) => m.t === 'hello', 'hello')))

  // A host that is asked for a kind it does not know says so.
  app.send({ t: 'spawn', rid: 1, id: 's_odd', kind: 'window', spawn: { file: process.execPath, args: [], cwd: dataDir, env: {}, cols: 80, rows: 24 } })
  const odd = await app.until((m) => m.t === 'spawned' && m.rid === 1, 'answer to an unknown kind')
  check('a kind it does not know is refused', odd?.ok === false, JSON.stringify(odd))

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE

  // One that fails says why, from the end of its error output.
  const failing = ['-e', "process.stderr.write('x'.repeat(9000) + '\\nNot signed in\\n'); process.exit(3)"]
  app.send({ t: 'spawn', rid: 3, id: 's_fails', kind: 'pipe', spawn: { file: process.execPath, args: failing, cwd: dataDir, env, cols: 0, rows: 0 } })
  const failed = await app.until((m) => m.t === 'exit' && m.id === 's_fails', 'the failing one’s end')
  check('a pipe that fails says why, from the end of its error output', failed?.exitCode === 3 && failed.error?.endsWith('Not signed in') && failed.error.length <= 4096, JSON.stringify(failed)?.slice(0, 200))
  app.send({ t: 'spawn', rid: 2, id: 's_chat', kind: 'pipe', spawn: { file: process.execPath, args: [agent], cwd: dataDir, env, cols: 0, rows: 0, statusSource: 'hooks' } })
  const spawned = await app.until((m) => m.t === 'spawned' && m.rid === 2, 'spawned')
  check('a pipe starts', spawned?.ok === true && spawned.pid > 0, JSON.stringify(spawned))
  const pid = spawned?.pid
  check('what it prints comes as it does', !!(await app.until(() => printed(app).includes('"subtype":"init"'), 'its first line')))

  app.send({ t: 'write', id: 's_chat', data: userLine('hello') })
  check('what is written to it reaches it', !!(await app.until(() => printed(app).includes('echo: hello'), 'its reply')))
  const done = await app.until((m) => m.t === 'status' && m.id === 's_chat' && m.status === 'waiting', 'waiting')
  check('its status is waiting once its turn ends', !!done, JSON.stringify(app.got.filter((m) => m.t === 'status')))

  app.send({ t: 'write', id: 's_chat', data: userLine('slow') })
  await app.until(() => printed(app).includes('echo: slow'), 'the slow reply')
  const statusesBefore = app.got.filter((m) => m.t === 'status').length
  app.send({ t: 'status-hook', id: 's_chat', event: { name: 'UserPromptSubmit', sessionId: 's_chat' } })
  check('a turn reported by its hook makes it working', !!(await app.until((m, i) => m.t === 'status' && m.status === 'working' && app.got.indexOf(m) >= statusesBefore, 'working')))
  app.send({ t: 'write', id: 's_chat', data: JSON.stringify({ type: 'control_request', request_id: 'int-1', request: { subtype: 'interrupt' } }) + '\n' })
  const stopped = await app.until((m) => m.t === 'status' && m.status === 'waiting' && app.got.indexOf(m) > statusesBefore, 'waiting after the interrupt')
  check('a stopped turn makes it waiting, not failed', !!stopped)

  // Started twice under one ID (the app had given up waiting for the first, say): only the last runs.
  const waits = ['-e', "console.log('here ' + process.pid); setInterval(() => {}, 1000)"]
  const runs = (p) => {
    try {
      process.kill(p, 0)
      return true
    } catch {
      return false
    }
  }
  const twice = []
  for (const rid of [21, 22]) {
    app.send({ t: 'spawn', rid, id: 's_twice', kind: 'pipe', spawn: { file: process.execPath, args: waits, cwd: dataDir, env, cols: 0, rows: 0 } })
    twice.push((await app.until((m) => m.t === 'spawned' && m.rid === rid, 'spawned'))?.pid)
  }
  check('started again under its ID, a session’s last process ends', !!(await app.until((m) => m.t === 'exit' && m.id === 's_twice' && m.pid === twice[0], 'its exit')) && !runs(twice[0]))
  check('and the new one runs, its output passed on', !!(await app.until((m) => m.t === 'data' && m.pid === twice[1] && m.data.includes('here ' + twice[1]), 'its output')) && runs(twice[1]))
  app.send({ t: 'kill', id: 's_twice' })
  check('and ends when asked', !!(await app.until((m) => m.t === 'exit' && m.pid === twice[1], 'its exit')))

  // The same with both asked for at once, the first not started yet as the second is taken: the one
  // asked for last is the one that runs, a terminal or a pipe.
  let rid = 30
  for (const [first, last] of [['pipe', 'terminal'], ['terminal', 'pipe'], ['pipe', 'pipe']]) {
    const id = `s_${first}_${last}`
    const [one, two] = [++rid, ++rid]
    const ask = (rid, kind) => JSON.stringify({ t: 'spawn', rid, id, kind, spawn: { file: process.execPath, args: waits, cwd: dataDir, env, cols: 80, rows: 24 } }) + '\n'
    app.socket.write(ask(one, first) + ask(two, last))
    const answers = [await app.until((m) => m.t === 'spawned' && m.rid === one, 'the first answer'), await app.until((m) => m.t === 'spawned' && m.rid === two, 'the last answer')]
    const printedBy = (pid) => app.got.some((m) => m.t === 'data' && m.pid === pid && m.data.includes('here'))
    check(`asked for at once, a ${first} then a ${last}: the last runs`, answers[1]?.ok === true && !!(await app.until(() => printedBy(answers[1].pid), 'its output')) && runs(answers[1].pid), JSON.stringify(answers))
    check('and the first does not', answers[0]?.ok === false || !!(await app.until((m) => m.t === 'exit' && m.pid === answers[0]?.pid, 'its exit')), JSON.stringify(answers))
    app.send({ t: 'kill', id })
    check('ended when asked, none is left', !!(await app.until((m) => m.t === 'exit' && m.pid === answers[1]?.pid, 'its exit')) && !answers.some((a) => a?.pid && runs(a.pid)))
  }

  // The app goes, asking the host to stay; one that comes again takes the pipe up.
  app.send({ t: 'keep', forMs: 60_000 })
  app.socket.end()
  await new Promise((r) => setTimeout(r, 500))
  const again = client()
  again.send({ t: 'hello', token, protocol: 1 })
  const hello = await again.until((m) => m.t === 'hello', 'hello again')
  check('the host tells the app that comes again of the pipe', !!hello?.terminals?.find((t) => t.id === 's_chat' && t.pid === pid), JSON.stringify(hello?.terminals))
  again.send({ t: 'attach', id: 's_chat', pid })
  const replay = await again.until((m) => m.t === 'replay' && m.id === 's_chat', 'replay')
  check('it gets what the pipe printed lately', !!replay?.data.includes('echo: hello'), replay?.data.slice(0, 120))
  check('and its status', !!(await again.until((m) => m.t === 'status' && m.id === 's_chat' && m.status === 'waiting', 'status after attach')))

  again.send({ t: 'kill', id: 's_chat' })
  const exited = await again.until((m) => m.t === 'exit' && m.id === 's_chat', 'exit')
  check('asked to, it ends', !!exited)
  let alive = true
  try {
    process.kill(pid, 0)
  } catch {
    alive = false
  }
  check('its process is gone', !alive)
  again.send({ t: 'stop' })
} finally {
  await new Promise((r) => setTimeout(r, 500))
  try {
    host.kill()
  } catch {
    // Ended already.
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
