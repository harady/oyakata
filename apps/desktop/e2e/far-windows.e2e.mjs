// End-to-end check of the session host on a Windows machine reached over SSH (src/main/farParts.ts,
// farWindows.ts and src/host/connect.ts): what it needs is sent, it starts there apart from the
// connection, runs on while that is cut, and is found again. far-host.e2e.mjs is the same for a Linux.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config: that needs a
// machine made for it (see the `ssh` job in .github/workflows/screen-checks.yml), and rights to look into
// the other user's home folder. Without a host it only sees that the build has all that is sent.
//
//   pnpm build && node e2e/far-windows.e2e.mjs <host>

import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadAsBuilt } from '../src/mainImports.ts'
import { tempFolder } from './testData.mjs'

loadAsBuilt()
const { farCode, farId, prepareFar } = await import('../src/main/farParts.ts')
const { farAgents, farEnv, farFolders, keepFarFilesOf, putFarFiles, tidyFar } = await import('../src/main/farSession.ts')
const { powershell } = await import('../src/main/farWindows.ts')
const { startFarChat } = await import('../src/main/farChat.ts')
const { chatMachineReached, setStartFarWorker, unwatchAllChats, watchChat } = await import('../src/main/chatWatch.ts')
const { serveChatImage, setChatImageFolder } = await import('../src/main/chatImages.ts')
const { startOn } = await import('../src/main/machineStart.ts')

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
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const got = what()
    if (got) return got
  }
  return null
}

for (const target of ['win-x64', 'win-arm64']) {
  const code = farCode(scripts, ptyDir, target)
  const bytes = Object.values(code.files).reduce((sum, text) => sum + text.length * 0.75, 0)
  check(`the build has the code for ${target}`, bytes > 300_000 && bytes < 3_000_000 && code.files['connect.js'], `${Math.round(bytes)} bytes`)
}
const host = process.argv[2]
if (!host || process.platform !== 'win32') {
  console.log('The rest is checked on a Windows machine with an SSH server, whose name is given.')
  process.exit(failed ? 1 : 0)
}

const machine = { kind: 'ssh', name: host }
const commands = []
const start = (command) => (commands.push(command), startOn(machine, command))
const root = tempFolder('far-windows-')
const id = farId(join(root, 'app'))
const running = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}
/** The command lines of the programs of ours that run there. */
const ours = () => {
  const [file, ...args] = powershell("(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\").CommandLine | Where-Object { $_ -like '*.oyakata\\host*' }")
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true }).stdout.trim()
}

/** What Windows says of these, for one that should have ended. */
const described = (...pids) => {
  const [file, ...args] = powershell(`Get-CimInstance Win32_Process | Where-Object { ${pids.map((pid) => `$_.ProcessId -eq ${pid} -or $_.ParentProcessId -eq ${pid}`).join(' -or ')} } | ForEach-Object { "$($_.ProcessId) of $($_.ParentProcessId) $($_.CommandLine)" }`)
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true }).stdout.trim().slice(0, 1500)
}

/** One connection to the host there. */
function connection(command) {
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
        // Words of the machine's own.
      }
      rest = rest.slice(i + 1)
    }
  })
  void p.ended.then((e) => (c.ended = e))
  c.find = (t) => c.got.find((m) => m.t === t)
  c.hello = () => until(() => c.find('hello') || (c.ended && { ended: c.ended, wrong: c.wrong }), 45_000)
  c.printed = () => c.got.filter((m) => m.t === 'data' || m.t === 'replay').map((m) => m.data).join('')
  return c
}
const ticks = (text) => [...new Set([...text.matchAll(/tick-(\d+)-/g)].map((m) => Number(m[1])))]

const o = { start, scripts, ptyDir, cache: join(root, 'cache'), get: (url, signal) => fetch(url, { signal }), id }
const refused = await prepareFar({ ...o, agreed: false }).catch((err) => `${err.problem}: ${err.message}`)
check('nothing is put there before the person agrees', String(refused).startsWith('first'), JSON.stringify(refused))
let began = Date.now()
const ready = await prepareFar(o)
console.log(`  all of it was sent in ${Date.now() - began} ms`)
commands.length = 0
began = Date.now()
await prepareFar(o)
check('one that has it gets nothing again', commands.length === 2, `${commands.length} commands`)
console.log(`  seen in ${Date.now() - began} ms`)

const home = ready.data.replace(/\/\.oyakata\/.*$/, '').replaceAll('/', '\\')
const put = readdirSync(join(home, '.oyakata'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((sum, e) => sum + statSync(join(e.parentPath, e.name)).size, 0)
console.log(`  it takes ${Math.round(put / 1e6)} MB there`)
console.log(`  its home folder: ${home}`)
const copies = join(home, '.oyakata', 'host')
mkdirSync(join(copies, 'code-0123456789abcdef'))
utimesSync(join(copies, 'code-0123456789abcdef'), new Date(0), new Date(0))
const removed = await tidyFar(start, ready)
check('a copy an earlier version left is removed', removed.join() === 'code-0123456789abcdef' && readdirSync(copies).length === 2, `${removed} of ${readdirSync(copies)}`)

const { env, word } = await farEnv(start, ready)
const path = env.Path ?? env.PATH
check('the environment there is had', path?.toLowerCase().includes('system32') && env.USERPROFILE?.toLowerCase() === home.toLowerCase() && !env.SSH_CONNECTION, JSON.stringify(env).slice(0, 500))
check('and the machine has a word of its own', /^[0-9a-f-]{36}$/.test(word ?? '') && readFileSync(join(ready.data, 'machine-word'), 'utf8').trim() === word, word)
const folder = await putFarFiles(start, ready, 's1', { 'settings.json': { text: '{"a":"é"}' } })
check("a session's own file is put there", readFileSync(join(folder, 'settings.json'), 'utf8') === '{"a":"é"}', folder)
await keepFarFilesOf(start, ready, [])
check('and removed with the session', !existsSync(folder))
// As npm installs one.
const tools = join(home, 'npm tools')
mkdirSync(tools, { recursive: true })
writeFileSync(join(tools, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
writeFileSync(join(tools, 'cli.js'), 'console.log(JSON.stringify({ loggedIn: false }))')
const agents = await farAgents(start, ready, { ...env, Path: undefined, PATH: `${tools};${dirname(process.execPath)};${path}` }, ['claude', 'grok'])
check('whether an agent is there and signed in is told', agents.claude === 'needs-sign-in' && agents.grok === 'not-installed', JSON.stringify(agents))
const project = join(home, "it's a 100% 計画")
mkdirSync(join(project, '.git'), { recursive: true })
const top = await farFolders(start, ready)
check("the folders of the person's home are told", top.path?.toLowerCase() === home.replaceAll('\\', '/').toLowerCase() && top.folders?.some((f) => f.name === "it's a 100% 計画" && f.git), JSON.stringify(top).slice(0, 800))
const inside = await farFolders(start, ready, project)
check('and a folder with a space, a quote and other letters in its name is opened', inside.path?.endsWith("/it's a 100% 計画") && inside.git, JSON.stringify(inside))
check('a drive is opened', (await farFolders(start, ready, 'C:')).folders?.some((f) => f.name === 'Windows'))

// A conversation of Claude Code's there, kept elsewhere than usual, read as the app's chat reads it.
setChatImageFolder(join(root, 'images'))
const conversation = randomUUID()
const kept = join(home, 'elsewhere', 'projects', 'C--app')
mkdirSync(kept, { recursive: true })
const line = (entry) => appendFileSync(join(kept, `${conversation}.jsonl`), `${JSON.stringify(entry)}\n`)
const picture = randomBytes(200_000)
line({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: 'Look at é' } })
line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:/x.png' } }] } })
line({ type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture.toString('base64') } }] }] } })
const programs = []
setStartFarWorker((m) => (programs.push(startFarChat(start, ready, m, { ...env, CLAUDE_CONFIG_DIR: join(home, 'elsewhere') })), programs.at(-1)))
const entries = []
const said = (text) => JSON.stringify(entries).includes(text)
watchChat(host, 'claude', conversation, (more) => entries.push(...more), 0, () => `ssh://${host}/C:/app`)
chatMachineReached(machine)
check('a conversation there is read', await until(() => said('Look at é')), JSON.stringify(entries).slice(0, 500))
const address = entries.flatMap((e) => e.images ?? [])[0]
const image = await serveChatImage(String(address))
check('an image in it is fetched', picture.equals(Buffer.from(await image.arrayBuffer())), `${address} ${image.status}`)
line({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: 'Said later' } })
check('and what is said later', await until(() => said('Said later')))
unwatchAllChats()
for (const p of programs) p.stop()

const first = connection(ready.connect)
began = Date.now()
const hello = await first.hello()
check('the host starts and answers', hello?.protocol === 1 && hello.fingerprint === ready.fingerprint, JSON.stringify(hello))
console.log(`  in ${Date.now() - began} ms`)
if (hello?.t === 'hello') {
  const data = join(home, '.oyakata', 'data', id)
  const { token } = JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8'))
  check('its token stays there', token.length > 30 && !first.raw.includes(token) && !first.wrong.includes(token))
  const script = '0..3000 | ForEach-Object { "tick-$_-"; Start-Sleep -Milliseconds 50 }'
  const [file, ...args] = powershell(script)
  first.say({ t: 'spawn', rid: 1, id: 's1', kind: 'terminal', spawn: { file: `${file}.exe`, args, cwd: home, env, cols: 80, rows: 24, statusSource: 'none' } })
  const spawned = await until(() => first.find('spawned'))
  // By its number the host ends it.
  check('a terminal runs there', spawned?.ok && spawned.pid > 0 && (await until(() => ticks(first.printed()).length > 5, 40_000)), `${JSON.stringify(spawned)} ${first.printed().slice(0, 500)}`)

  // Cut: this end's program is ended from outside, with nothing said.
  first.stop()
  const seen = Math.max(...ticks(first.printed()))
  await wait(3000)
  check('only the host runs on there', ours().split(/\r?\n/).length === 1 && ours().includes('host.js'), ours())
  const second = connection(ready.connect)
  began = Date.now()
  const again = await second.hello()
  console.log(`  reached again in ${Date.now() - began} ms`)
  const kept = again?.terminals?.find((t) => t.id === 's1')
  check('after a cut, the same host has the same terminal', again?.pid === hello.pid && kept?.pid === spawned?.pid, JSON.stringify(again))
  second.say({ t: 'attach', id: 's1', pid: kept?.pid })
  await until(() => ticks(second.printed()).length > seen + 25)
  const all = ticks(second.printed())
  check('nothing it printed meanwhile is missing', all.length > seen + 25 && all.every((n, i) => n === i), `${all.length} after ${seen}: ${all.slice(0, 5)}`)

  second.say({ t: 'stop' })
  await until(() => second.ended && !running(hello.pid) && !running(spawned.pid))
  check('asked to stop, it ends with what it ran, and the connection with it', second.ended?.code === 0 && !running(hello.pid) && !running(spawned.pid), `${JSON.stringify(second.ended)}, the host ${hello.pid} ${running(hello.pid)}, the terminal ${spawned.pid} ${running(spawned.pid)}: ${described(hello.pid, spawned.pid)}`)

  // As after the machine went down: the note of a host that is gone.
  writeFileSync(join(data, 'session-host.json'), JSON.stringify({ pid: hello.pid, pipe: '\\\\.\\pipe\\oyakata-host-0000000000000000', protocol: 1, token }))
  const third = connection(ready.connect)
  const anew = await third.hello()
  check('a host that is gone is started anew', anew?.t === 'hello' && anew.pid !== hello.pid, JSON.stringify(anew))
  // Told to stop, it takes a connection while what it ran ends, and goes without a word: another is started.
  third.say({ t: 'spawn', rid: 1, id: 's1', kind: 'terminal', spawn: { file: 'cmd.exe', args: [], cwd: home, env, cols: 80, rows: 24, statusSource: 'none' } })
  await until(() => third.find('spawned'))
  third.say({ t: 'stop' })
  const next = connection(ready.connect)
  const other = await next.hello()
  check('one that is ending is not waited on, and another is started', other?.t === 'hello' && other.pid !== anew?.pid, JSON.stringify(other))
  next.say({ t: 'stop' })
  await until(() => third.ended && next.ended && !running(anew?.pid) && !running(other?.pid))

  // A machine the terminal library does not load on.
  const library = join(home, dirname(ready.connect[1]), 'node_modules', 'node-pty', 'prebuilds', `win32-${process.arch}`, 'conpty.node')
  const whole = readFileSync(library)
  writeFileSync(library, 'not a library')
  const fourth = connection(ready.connect)
  await fourth.hello()
  fourth.say({ t: 'spawn', rid: 1, id: 's1', kind: 'terminal', spawn: { file: 'cmd.exe', args: [], cwd: home, env, cols: 80, rows: 24, statusSource: 'none' } })
  const refused = await until(() => fourth.find('spawned'))
  check('a terminal that cannot start there says why', refused?.ok === false && /conpty/.test(refused.error), `${JSON.stringify(refused)} ${JSON.stringify(fourth.ended)} ${fourth.wrong}`)
  fourth.say({ t: 'stop' })
  check('nothing of ours is left running there', await until(() => !ours()), ours())
  // The app of the same build uses the same copy: the checks after this one do.
  writeFileSync(library, whole)
}

console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
