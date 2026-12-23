// End-to-end check of the session host on another machine (src/main/farParts.ts and
// src/host/connect.ts): what it needs is sent over the connection, it starts there, is spoken to
// over the same kind of connection, runs on while the connection is cut, and is found again. A
// conversation there is followed for the chat, with its images.
//
// On Linux only, where the other machine is this one: its programs get another home folder, once
// started here through a shell, and once over SSH, by a server for this machine alone that runs as this
// user, with keys made for the check. Elsewhere it only sees that the build has all that is sent.
// Node is downloaded from nodejs.org, as the app does.
//
//   pnpm build && node e2e/far-host.e2e.mjs

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadAsBuilt } from '../src/mainImports.ts'
import { tempFolder } from './testData.mjs'

loadAsBuilt()
const { farCode, farId, prepareFar, FAR_NODE } = await import('../src/main/farParts.ts')
const { farAgents, farEnv, farFolders, keepFarFilesOf, putFarFiles, tidyFar } = await import('../src/main/farSession.ts')
const { startFarChat } = await import('../src/main/farChat.ts')
const { chatMachineReached, setStartFarWorker, unwatchAllChats, watchChat } = await import('../src/main/chatWatch.ts')
const { serveChatImage, setChatImageFolder } = await import('../src/main/chatImages.ts')

const scripts = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'main')
const ptyDir = join(scripts, 'far', 'node-pty')
if (!existsSync(join(scripts, 'connect.js'))) {
  console.error(`No ${join(scripts, 'connect.js')}: run pnpm build first`)
  process.exit(1)
}

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (what, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) {
    const got = what()
    if (got) return got
  }
  return null
}

for (const processor of ['x64', 'arm64']) {
  const code = farCode(scripts, ptyDir, `${process.platform}-${processor}`)
  const bytes = Object.values(code.files).reduce((sum, text) => sum + text.length * 0.75, 0)
  check(`the build has the code for Linux on ${processor}`, bytes > 100_000 && bytes < 3_000_000 && code.files['connect.js'], `${Math.round(bytes)} bytes`)
}
if (process.platform === 'win32') {
  console.log('The rest is checked on Linux only.')
  process.exit(failed ? 1 : 0)
}

const root = process.platform === 'darwin' ? mkdtempSync('/private/tmp/f') : tempFolder('far-')
const quoted = (command) => command.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' ')

/** A program started on the "other machine", as the app gives it to farParts.ts. */
function program(file, args, env) {
  const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
  return {
    input: child.stdin,
    output: child.stdout,
    errors: child.stderr,
    ended: new Promise((done) => {
      child.on('error', (err) => done({ code: null, why: err.message }))
      child.on('close', (code) => done({ code }))
    }),
    stop: () => child.kill('SIGKILL'),
  }
}

const plain = { ...(process.env.FAR_SHELL ? { SHELL: process.env.FAR_SHELL } : {}), PATH: process.env.PATH, LANG: 'C.UTF-8' }
function throughShell(home) {
  return (command) => program('/bin/sh', ['-c', `exec ${quoted(command)}`], { ...plain, HOME: home })
}

/** Ends the SSH server, if one was started. */
let endServer = async () => {}

/** An SSH server for this machine only, and the way to it. */
async function throughSsh(home) {
  const sshd = ['/usr/sbin/sshd', '/usr/bin/sshd'].find((path) => existsSync(path))
  if (!sshd) return null
  const keys = join(root, 'ssh')
  mkdirSync(keys, { mode: 0o700 })
  for (const name of ['server', 'person']) spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(keys, name)])
  const port = await new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => done(port))
    })
  })
  const config = join(keys, 'sshd_config')
  writeFileSync(
    config,
    [`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${join(keys, 'server')}`, `AuthorizedKeysFile ${join(keys, 'person.pub')}`, 'PidFile none', 'UsePAM no', 'StrictModes no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', `SetEnv "HOME=${home}"`, ''].join('\n'),
  )
  const server = spawn(sshd, ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] })
  let said = ''
  server.stderr.setEncoding('utf8').on('data', (text) => (said += text))
  endServer = () => new Promise((done) => server.once('exit', done).kill())
  if (!(await until(() => said.includes('listening on')))) throw new Error(`the SSH server did not start: ${said}`)
  const known = join(keys, 'known')
  writeFileSync(known, `[127.0.0.1]:${port} ${readFileSync(join(keys, 'server.pub'), 'utf8')}`)
  const args = ['-F', 'none', '-p', String(port), '-i', join(keys, 'person'), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', `UserKnownHostsFile=${known}`, '-o', 'StrictHostKeyChecking=yes', `${userInfo().username}@127.0.0.1`]
  return (command) => program('ssh', [...args, quoted(command)], plain)
}

/** One connection to the host there. */
function connection(start, command) {
  const p = start(command)
  const c = { got: [], raw: '', wrong: '', ended: null, stop: p.stop, say: (m) => p.input.write(`${JSON.stringify(m)}\n`) }
  let rest = ''
  p.input.on('error', () => {})
  p.errors.setEncoding('utf8').on('data', (text) => (c.wrong += text))
  p.output.setEncoding('utf8').on('data', (text) => {
    c.raw += text
    rest += text
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      try {
        c.got.push(JSON.parse(rest.slice(0, i)))
      } catch {
        // The sign-in script's own words.
      }
      rest = rest.slice(i + 1)
    }
  })
  void p.ended.then((e) => (c.ended = e))
  c.find = (t) => c.got.find((m) => m.t === t)
  c.hello = () => until(() => c.find('hello') || (c.ended && { ended: c.ended, wrong: c.wrong }))
  c.printed = () => c.got.filter((m) => m.t === 'data' || m.t === 'replay').map((m) => m.data).join('')
  return c
}

const running = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const ticks = (text) => [...text.matchAll(/tick-(\d+)-/g)].map((m) => Number(m[1]))

const cache = join(root, 'cache')
setChatImageFolder(join(root, 'images'))
const id = farId(join(root, 'app'))
let downloads = 0

/** A conversation of Claude Code's there, in the folder the person's startup file names, read as the app's chat reads it. */
async function checkChat(way, home, start, ready, env) {
  const machine = { kind: 'ssh', name: way.replaceAll(' ', '-') }
  const conversation = randomUUID()
  const folder = join(home, 'elsewhere', 'projects', '-home-app')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${conversation}.jsonl`)
  const line = (o) => appendFileSync(file, `${JSON.stringify(o)}\n`)
  const says = (text) => line({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: text } })
  const picture = randomBytes(200_000)
  says('Look at é')
  line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x.png' } }] } })
  line({ type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture.toString('base64') } }] }] } })
  const programs = []
  setStartFarWorker((m) => (programs.push(startFarChat(start, ready, m, env)), programs.at(-1)))
  const got = []
  const said = (text) => JSON.stringify(got).includes(text)
  const began = Date.now()
  watchChat(way, 'claude', conversation, (entries) => got.push(...entries), 0, () => `ssh://${machine.name}/home/app`)
  chatMachineReached(machine)
  check(`${way}: a conversation there is read`, await until(() => said('Look at é')), JSON.stringify(got).slice(0, 500))
  console.log(`  in ${Date.now() - began} ms`)
  const address = got.flatMap((e) => e.images ?? [])[0]
  const image = await serveChatImage(String(address))
  check(`${way}: an image in it is fetched`, picture.equals(Buffer.from(await image.arrayBuffer())), `${address} ${image.status}`)
  programs[0].stop()
  says('Said during the cut')
  check(`${way}: after a cut it is read on, once`, (await until(() => said('Said during the cut'))) && programs.length === 2 && got.filter((e) => JSON.stringify(e).includes('Look at é')).length === 1, `${programs.length} programs, ${JSON.stringify(got).slice(0, 500)}`)
  unwatchAllChats()
  const left = () => spawnSync('pgrep', ['-f', 'far.js chat'], { encoding: 'utf8' }).stdout.trim()
  const ran = left()
  programs[1].stop()
  check(`${way}: it ends with its connection`, ran && (await until(() => !left())), `${ran} then ${left()}`)
}

async function checkWay(way, home, start) {
  const commands = []
  const steps = new Set()
  const from = (command) => (commands.push(command), start(command))
  const o = { start: from, scripts, ptyDir, cache, get: (url, signal) => (downloads++, fetch(url, { signal })), id, progress: (step, done, total) => done === total && steps.add(step) }
  const refused = await prepareFar({ ...o, agreed: false }).catch((err) => err.problem)
  check(`${way}: nothing is put there before the person agrees`, refused === 'first' && !existsSync(join(home, '.oyakata')), String(refused))
  commands.length = 0
  const began = Date.now()
  const ready = await prepareFar(o)
  check(`${way}: a machine with nothing gets all of it`, commands.length === 3 && steps.has('send'), `${commands.length} commands, ${[...steps]}`)
  console.log(`  in ${Date.now() - began} ms`)
  if (process.platform === 'darwin') {
    const at = dirname(ready.connect[1])
    for (const [file, args] of [['xattr', ['-lr', at]], ['codesign', ['-dv', '--verbose=2', ready.connect[0]]], ['spctl', ['-a', '-vv', '-t', 'exec', ready.connect[0]]], ['spctl', ['-a', '-vv', '-t', 'exec', join(at, 'node_modules/node-pty/prebuilds', `darwin-${process.arch}`, 'spawn-helper')]], ['ls', ['-l', join(at, 'node_modules/node-pty/prebuilds', `darwin-${process.arch}`)]]]) { const r = spawnSync(file, args, { encoding: 'utf8' }); console.log(`GATE ${file} ${r.status}: ${(r.stdout + r.stderr).trim().slice(0, 900)}`) }
  }
  commands.length = 0
  await prepareFar(o)
  check(`${way}: one that has it gets nothing again`, commands.length === 1, `${commands.length} commands`)
  const copies = join(home, '.oyakata', 'host')
  mkdirSync(join(copies, 'code-0123456789abcdef'))
  utimesSync(join(copies, 'code-0123456789abcdef'), new Date(0), new Date(0))
  const removed = await tidyFar(start, ready)
  check(`${way}: a copy an earlier version left is removed`, removed.join() === 'code-0123456789abcdef' && readdirSync(copies).length === 2, `${removed} of ${readdirSync(copies)}`)
  check(`${way}: only its user can look into it`, (statSync(join(home, '.oyakata')).mode & 0o077) === 0)

  const { env, word } = await farEnv(start, ready)
  check(`${way}: the environment is that of a shell the person types in`, env.PATH?.startsWith(`${home}/only-typed:`) && env.HOME === home && !env.SSH_CONNECTION && !env.TERM, JSON.stringify(env).slice(0, 500))
  check(`${way}: and the machine has a word of its own`, /^[0-9a-f-]{36}$/.test(word ?? '') && readFileSync(join(ready.data, 'machine-word'), 'utf8').trim() === word, word)
  const folder = await putFarFiles(start, ready, 's1', { 'relay.sh': { text: '#!/bin/sh\necho relayed\n', run: true } })
  check(`${way}: a session's own program is put there`, spawnSync(join(folder, 'relay.sh'), { encoding: 'utf8' }).stdout === 'relayed\n', folder)
  await keepFarFilesOf(start, ready, [])
  check(`${way}: and removed with the session`, !existsSync(folder))
  // Installed for this person only, in the folder their startup file adds.
  mkdirSync(join(home, 'only-typed'), { recursive: true })
  writeFileSync(join(home, 'only-typed', 'claude'), '#!/bin/sh\necho "{\\"loggedIn\\": false}"\n', { mode: 0o755 })
  const agents = await farAgents(start, ready, env, ['claude', 'grok'])
  check(`${way}: whether an agent is there and signed in is told`, agents.claude === 'needs-sign-in' && agents.grok === 'not-installed', JSON.stringify(agents))
  const project = join(home, "it's a project")
  mkdirSync(join(project, '.git'), { recursive: true })
  const top = await farFolders(start, ready)
  check(`${way}: the folders of the person's home are told`, top.path === realpathSync(home) && top.folders?.some((f) => f.name === "it's a project" && f.git), JSON.stringify(top))
  const inside = await farFolders(start, ready, project)
  check(`${way}: and a folder with a space and a quote in its name is opened`, inside.path === realpathSync(project) && inside.git, JSON.stringify(inside))
  await checkChat(way, home, start, ready, env)

  const first = connection(start, ready.connect)
  const hello = await first.hello()
  check(`${way}: the host starts and answers`, hello?.protocol === 1 && hello.fingerprint === ready.fingerprint, JSON.stringify(hello))
  if (hello?.t !== 'hello') return
  const data = join(home, '.oyakata', 'data', id)
  const { token } = JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8'))
  check(`${way}: its token stays there`, token.length > 30 && !first.raw.includes(token) && !first.wrong.includes(token))
  const environment = process.platform === 'darwin' ? spawnSync('ps', ['eww', '-o', 'command=', '-p', String(hello.pid)], { encoding: 'utf8' }).stdout : readFileSync(`/proc/${hello.pid}/environ`, 'utf8')
  check(`${way}: it keeps nothing of the connection`, !environment.includes('SSH_'), environment.replace(/\0/g, ' ').slice(0, 300))
  const script = 'i=0; while [ $i -lt 3000 ]; do echo "tick-$i-"; i=$((i+1)); sleep 0.05; done'
  first.say({ t: 'spawn', rid: 1, id: 's1', kind: 'terminal', spawn: { file: '/bin/sh', args: ['-c', script], cwd: home, env: { ...plain, HOME: home }, cols: 80, rows: 24, statusSource: 'none' } })
  const spawned = await until(() => first.find('spawned'))
  check(`${way}: a terminal runs there`, spawned?.ok && (await until(() => ticks(first.printed()).length > 5)), JSON.stringify(spawned))

  // Cut: this end's program is ended from outside, with nothing said.
  first.stop()
  const seen = Math.max(...ticks(first.printed()))
  await wait(1500)
  const second = connection(start, ready.connect)
  const again = await second.hello()
  const kept = again?.terminals?.find((t) => t.id === 's1')
  check(`${way}: after a cut, the same host has the same terminal`, again?.pid === hello.pid && kept?.pid === spawned?.pid, JSON.stringify(again))
  second.say({ t: 'attach', id: 's1', pid: kept?.pid })
  await until(() => ticks(second.printed()).length > seen + 25)
  const all = ticks(second.printed())
  check(`${way}: nothing it printed meanwhile is missing`, all.length > seen + 25 && all.every((n, i) => n === i), `${all.length} after ${seen}: ${all.slice(0, 5)}`)

  second.say({ t: 'stop' })
  await until(() => second.ended && !running(hello.pid) && !running(spawned.pid))
  check(`${way}: asked to stop, it ends with what it ran, and the connection with it`, second.ended?.code === 0 && !running(hello.pid) && !running(spawned.pid), JSON.stringify(second.ended))

  // As after the machine went down: the note of a host that is gone.
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'session-host.json'), JSON.stringify({ pid: hello.pid, pipe: join(data, 'oyakata-host-0000000000000000.sock'), protocol: 1, token }))
  const third = connection(start, ready.connect)
  const anew = await third.hello()
  check(`${way}: a host that is gone is started anew`, anew?.t === 'hello' && anew.pid !== hello.pid, JSON.stringify(anew))
  third.say({ t: 'stop' })
  await until(() => third.ended)

  // One told to stop still takes a connection while what it ran ends, and goes without a word.
  const pipe = join(data, 'oyakata-host-1111111111111111.sock')
  let came = 0
  const ending = createServer((socket) => (came++, socket.on('error', () => {}), setTimeout(() => socket.destroy(), 500)))
  await new Promise((done) => ending.listen(pipe, done))
  writeFileSync(join(data, 'session-host.json'), JSON.stringify({ pid: hello.pid, pipe, protocol: 1, token }))
  const next = connection(start, ready.connect)
  const other = await next.hello()
  check(`${way}: one that is ending is not waited on, and another is started`, came === 1 && other?.t === 'hello' && other.pid !== hello.pid, `${came} ${JSON.stringify(other)}`)
  ending.close()
  next.say({ t: 'stop' })
  await until(() => next.ended)

  // A system the terminal library does not load on.
  const broken = join(dirname(ready.connect[1]), 'node_modules', 'node-pty', 'prebuilds', `${process.platform}-${process.arch}`, 'pty.node')
  writeFileSync(broken, 'not a library')
  const fourth = connection(start, ready.connect)
  await until(() => fourth.ended)
  check(`${way}: a host that cannot start says why`, fourth.ended?.code === 1 && /^oyakata: the session host ended as it started.*pty\.node/m.test(fourth.wrong), `${JSON.stringify(fourth.ended)} ${fourth.wrong}`)
}

const homes = ['shell', 'ssh'].map((name) => {
  const home = join(root, `home ${name}`)
  mkdirSync(home)
  // Prints words of its own, as such files do though they should not: bash reads it when started
  // over SSH too. It adds a folder to PATH only for a shell someone types in, as Ubuntu's own does.
  writeFileSync(join(home, '.bashrc'), 'echo "Welcome!"\ncase $- in *i*) ;; *) return;; esac\nPATH=$HOME/only-typed:$PATH\nexport CLAUDE_CONFIG_DIR=$HOME/elsewhere\n')
  writeFileSync(join(home, '.bash_profile'), '. ~/.bashrc\n')
  // zsh's own, as on a Mac.
  writeFileSync(join(home, '.zshrc'), 'echo "Welcome!"\nPATH=$HOME/only-typed:$PATH\nexport CLAUDE_CONFIG_DIR=$HOME/elsewhere\n')
  return home
})
await checkWay('through a shell', homes[0], throughShell(homes[0]))
const ssh = await throughSsh(homes[1])
if (ssh) await checkWay('over SSH', homes[1], ssh)
else check('there is an SSH server to check with', !process.env.CI, 'no sshd')
check(`Node ${FAR_NODE.version} is downloaded once`, downloads === 1, `${downloads} times`)

await endServer()
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
