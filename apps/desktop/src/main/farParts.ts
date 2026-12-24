// What the session host needs to run on another machine (a Linux reached over SSH or in WSL, or a
// Windows reached over SSH: see farWindows.ts for what is done otherwise there), and
// how it gets there: sent over the connection itself, so that the machine needs no way to the
// internet and nothing installed on it. All of it goes in `~/.oyakata` there, in folders made once
// and named by what they hold, as the host's copy on this computer (see hostFiles.ts):
//
//   host/node-v<version>-<system>-<processor>  the Node it runs on
//   host/code-<mark>                         the host's script, those that connect to it and help the
//                                            app there (src/host/connect.ts, far.ts), the chat
//                                            worker (src/main/chatWorker.ts) and the terminal
//                                            library
//   data/<id>                                what the host started for this app keeps
//
// Node is not in the app's installer: it is downloaded from nodejs.org, the first time a machine needs
// it, and checked here against the mark kept below before any of it is sent.
//
// Copies nothing uses any more are removed there (see tidyFar in farSession.ts).

import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { Readable, Transform, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dropPart, keepPart, lookWindows, makePart, ourPath, powershell, tarOf } from './farWindows'
import { readInTime, writeFileInPlaceSync } from './fileInPlace'
import { hostFingerprint, hostScriptFiles, ptyScriptsMark, runtimeLabel } from '../shared/hostFingerprint'

/** A program running on the other machine, spoken to over its standard streams. */
export interface FarProgram {
  input: Writable
  output: Readable
  errors: Readable
  /** Never fails: `why` says what kept it from starting, or cut it off. */
  ended: Promise<{ code: number | null; why?: string }>
  stop(): void
}

/** Starts a program on the other machine: its name and what it is given, each passed on as it is. */
export type StartFar = (command: string[]) => FarProgram

export type FarProcessor = 'x64' | 'arm64'
/** A system and its processor, as Node names its archives. */
export type FarTarget = `${'linux' | 'darwin' | 'win'}-${FarProcessor}`

/**
 * The Node the host runs on there, and the SHA-256 of its archives, as published beside them
 * (https://nodejs.org/dist/v<version>/SHASUMS256.txt). It needs glibc 2.28, as the terminal library
 * does on Linux. The gzip archive rather than the smaller xz: not every machine can open that.
 */
export const FAR_NODE: { version: string; sha256: Record<FarTarget, string> } = {
  version: '24.24.0',
  sha256: {
    'linux-x64': 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
    'linux-arm64': 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
    'darwin-x64': '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
    'darwin-arm64': 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
    'win-x64': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    'win-arm64': 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
  },
}

/** What kept a machine from being made ready. `message` holds what was said there, in English. */
export type FarProblem =
  /** Nothing was ever put there, and the person has not agreed to it yet (see `agreed` of prepareFar). */
  | 'first'
  /** It could not be reached, or runs no commands. */
  | 'unreachable'
  /** Not a system above, or not one sessions can run on yet. */
  | 'system'
  /** Node could not be downloaded to this computer. */
  | 'download'
  /** The parts could not be written there (no room, no right to), or the connection went meanwhile. */
  | 'send'
  /** Node does not run there: too old a system, or one with another C library. */
  | 'runtime'

export class FarError extends Error {
  readonly problem: FarProblem
  constructor(problem: FarProblem, message: string) {
    super(message)
    this.problem = problem
  }
}

/** The name of Node's folder, in its archive and on the machine. */
function nodeName(target: FarTarget): string {
  return `node-v${FAR_NODE.version}-${target}`
}

// What the machine's shell is given to run. It passes through the shell its user signs in to first,
// whichever that is, inside single quotes: so none of these has a single quote, a backslash, an
// exclamation mark or a line break in it, which some of them read even there (farParts.test.ts).

/** Says what the machine is, and which of the folders named it has. Marked, as a sign-in script may print words of its own. */
export const LOOK =
  'echo "oyakata system: $(uname -s) $(uname -m)"; echo "oyakata home: $HOME"; ' +
  'if [ -d "$HOME/.oyakata/host" ]; then echo "oyakata was here"; fi; ' +
  'for f in "$@"; do if [ -d "$HOME/.oyakata/host/$f" ]; then echo "oyakata has: $f"; fi; done'

/** What TAKE_NODE ends with when Node came whole and does not run. */
const DOES_NOT_RUN = 3

/** Takes Node's archive from its input: $1 the folder's name, $2 a name for it until it is whole. */
export const TAKE_NODE =
  'umask 077; mkdir -p "$HOME/.oyakata/host" && cd "$HOME/.oyakata/host" && mkdir "$2" || exit 1; ' +
  'if tar xzf - -C "$2" "$1/bin/node" "$1/LICENSE" && mv "$2/$1/bin/node" "$2/$1/LICENSE" "$2" && rm -r "$2/$1"; then s=0; else s=1; fi; ' +
  `if [ $s = 0 ]; then "$2/node" --version || s=${DOES_NOT_RUN}; fi; ` +
  'if [ $s = 0 ] && [ -d "$1" ]; then rm -r "$2"; elif [ $s = 0 ]; then mv "$2" "$1" || s=1; fi; ' +
  'if [ $s = 0 ]; then echo "oyakata done"; else rm -rf "$2"; fi; exit $s'

/** Takes the code, packed, from its input, for Node: the folder's name, and a name for it until it is whole. */
export const TAKE_CODE =
  'const f=require("node:fs"),p=require("node:path"),[to,part]=process.argv.slice(1).map((n)=>p.join(require("node:os").homedir(),".oyakata","host",n));' +
  'const s=[];process.stdin.on("data",(d)=>{s.push(d)}).on("end",()=>{' +
  'const files=Object.entries(JSON.parse(require("node:zlib").gunzipSync(Buffer.concat(s))));' +
  'for(const [name,text] of files){const at=p.join(part,name);f.mkdirSync(p.dirname(at),{recursive:true,mode:0o700});f.writeFileSync(at,Buffer.from(text,"base64"),{mode:name.endsWith("/spawn-helper")?0o700:0o600})}' +
  'if(f.existsSync(to))void f.promises.rm(part,{recursive:true});else f.renameSync(part,to);' +
  'console.log("oyakata done")})'

export interface FarCode {
  /** Each file by its path in the folder, with what it holds in base64. */
  files: Record<string, string>
  /** The folder's name there: a mark of all of it. */
  folder: string
  /** The mark the host there says it has (`fingerprint` in its hello) when it runs this code. */
  fingerprint: string
}

/** The code to send: from the folder of the built scripts, and that of the terminal library for other machines. */
export function farCode(scripts: string, linuxPtyDir: string, target: FarTarget): FarCode {
  const windows = target.startsWith('win')
  // As the build leaves the two (see farTerminalLibrary in electron.vite.config.ts).
  const ptyDir = windows ? `${linuxPtyDir}-win32` : linuxPtyDir
  const files: Record<string, string> = {}
  for (const script of ['host.js', 'connect.js', 'far.js', 'chat-worker.js', 'folder-worker.js', 'usage-worker.js']) {
    const own = hostScriptFiles(join(scripts, script))
    if (!own.length) throw new Error(`No ${script} to send`)
    for (const file of own) {
      const path = relative(scripts, file.path).split(sep).join('/')
      if (path.startsWith('..')) throw new Error(`The host loads a file outside its folder: ${file.path}`)
      files[path] = Buffer.from(file.text).toString('base64')
    }
  }
  const take = (path: string): void => {
    files[`node_modules/node-pty/${path}`] = readFileSync(join(ptyDir, path)).toString('base64')
  }
  const lib = (at: string): void => {
    for (const e of readdirSync(join(ptyDir, at), { withFileTypes: true })) {
      if (e.isDirectory()) lib(`${at}/${e.name}`)
      else if (e.name.endsWith('.js') && !e.name.endsWith('.test.js')) take(`${at}/${e.name}`)
    }
  }
  take('package.json')
  take('LICENSE')
  lib('lib')
  if (windows) for (const part of ['conpty.node', 'conpty_console_list.node']) take(`prebuilds/${target.replace('win', 'win32')}/${part}`)
  else take(`prebuilds/${target}/pty.node`)
  // The terminal library starts each program through it on macOS.
  if (target.startsWith('darwin')) take(`prebuilds/${target}/spawn-helper`)
  const hash = createHash('sha256')
  for (const path of Object.keys(files).sort()) hash.update(`${path}\n${files[path]}\n`)
  const { version } = JSON.parse(readFileSync(join(ptyDir, 'package.json'), 'utf8')) as { version: string }
  return {
    files,
    folder: `code-${hash.digest('hex').slice(0, 16)}`,
    fingerprint: hostFingerprint(join(scripts, 'host.js'), `${version} ${ptyScriptsMark(join(ptyDir, 'lib'))}`, runtimeLabel({ node: FAR_NODE.version })),
  }
}

/** How far a download or a sending is, in bytes. */
export type FarProgress = (step: 'download' | 'send', done: number, total: number) => void

/** Passes on what goes through, telling how much has. */
function counted(told: (done: number) => void): Transform {
  let done = 0
  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      done += chunk.length
      told(done)
      next(null, chunk)
    },
  })
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const piece of createReadStream(file)) hash.update(piece as Buffer)
  return hash.digest('hex')
}

/** Fetches a page, until `signal` says to give up. The app gives net.fetch, which goes by the proxy the computer names. */
export type Get = (url: string, signal: AbortSignal) => Promise<Response>

/** nodejs.org has this long to answer, and to go on sending. */
const DOWNLOAD_QUIET_MS = 30_000

/** Node's archive on this computer: the one in `cache` when it is whole, else downloaded there. */
export async function nodeArchive(target: FarTarget, cache: string, get: Get, progress: FarProgress = () => {}, node = FAR_NODE, quietMs = DOWNLOAD_QUIET_MS): Promise<string> {
  const name = `node-v${node.version}-${target}.${target.startsWith('win') ? 'zip' : 'tar.gz'}`
  const file = join(cache, name)
  const right = node.sha256[target]
  try {
    if ((await sha256Of(file)) === right) return file
  } catch {
    // Not downloaded yet.
  }
  const part = `${file}.${randomBytes(4).toString('hex')}.part`
  const given = new AbortController()
  const giveUp = (): void => given.abort(new Error('nodejs.org does not answer'))
  let timer = setTimeout(giveUp, quietMs)
  try {
    mkdirSync(cache, { recursive: true })
    // Those of versions sent no more, and any left half downloaded.
    for (const old of readdirSync(cache)) if (/^node-v.*\.(tar\.gz|zip)(\.[0-9a-f]+\.part)?$/.test(old) && !old.startsWith(`node-v${node.version}-`)) rmSync(join(cache, old), { force: true })
    const response = await get(`https://nodejs.org/dist/v${node.version}/${name}`, given.signal)
    if (!response.ok || !response.body) throw new Error(`nodejs.org answered ${response.status}`)
    const total = Number(response.headers.get('content-length')) || 0
    const came = counted((done) => {
      clearTimeout(timer)
      timer = setTimeout(giveUp, quietMs)
      progress('download', done, total)
    })
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), came, createWriteStream(part), { signal: given.signal })
    if ((await sha256Of(part)) !== right) throw new Error(`${name} is not the file it should be`)
    renameSync(part, file)
    return file
  } catch (err) {
    rmSync(part, { force: true })
    const why: unknown = given.signal.aborted ? given.signal.reason : err
    throw new FarError('download', why instanceof Error ? why.message : String(why))
  } finally {
    clearTimeout(timer)
  }
}

/** The machine has this long to answer, and to go on taking what it is sent. */
export const QUIET_MS = 60_000
/**
 * What was handed to the connection is not there yet: some of it waits on this computer, about 2 MB with
 * ssh. This much is allowed for, on the slowest line that is still of use (a phone's, once it is held back).
 * A line that is cut is told by ssh itself, much sooner.
 */
const ON_ITS_WAY = 4 * 1024 * 1024
const SLOWEST_BYTES_A_MS = 8
/** The most of what a program said that is kept: its end. A person's whole environment fits. */
const KEPT_CHARS = 512 * 1024

/** Runs a program there to its end, with `body` as its input, and gives what it said. `taken`: how much of it has gone. */
export async function runFar(start: StartFar, command: string[], body: Iterable<string | Buffer> | Readable | null, quietMs: number, taken?: (done: number) => void): Promise<{ code: number | null; said: string; wrong: string }> {
  const program = start(command)
  let said = ''
  let wrong = ''
  let quiet = false
  let timer: NodeJS.Timeout | undefined
  const heard = (given = 0): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      quiet = true
      program.stop()
    }, quietMs + Math.min(given, ON_ITS_WAY) / SLOWEST_BYTES_A_MS)
  }
  heard()
  program.output.setEncoding('utf8').on('data', (text: string) => (said = (said + text).slice(-KEPT_CHARS)))
  program.errors.setEncoding('utf8').on('data', (text: string) => (wrong = (wrong + text).slice(-KEPT_CHARS)))
  const source = body && (body instanceof Readable ? body : Readable.from(body))
  // Why it stopped taking its input is told by how it ends.
  const given = source ? pipeline(source, counted((done) => (heard(done), taken?.(done))), program.input).catch(() => {}) : Promise.resolve(void program.input.on('error', () => {}).end())
  const { code, why } = await program.ended
  clearTimeout(timer)
  source?.destroy()
  await given
  return { code, said, wrong: quiet ? 'no answer' : [why, wrong.trim()].filter(Boolean).join(': ') }
}

/** What went wrong there, in one line. */
export function told(r: { code: number | null; wrong: string }): string {
  return r.wrong.split('\n').slice(-3).join(' ').trim() || `ended with ${r.code}`
}

export interface FarMachine {
  target: FarTarget
  home: string
  /** Something was put there before, by this app or another computer's. */
  known: boolean
  has: (folder: string) => boolean
  /** On Windows, its own `tar`. */
  tar?: string
}

/** What LOOK said, or lookWindows. Null when it was neither: a shell of a Linux's kind on Windows says nothing of use here. */
export function readLook(said: string): FarMachine | null {
  const lines = said.split(/\r?\n/)
  const after = (mark: string): string[] => lines.filter((line) => line.startsWith(mark)).map((line) => line.slice(mark.length))
  const [system] = after('oyakata system: ')
  const [home] = after('oyakata home: ')
  if (system === undefined || !home || /^(MINGW|MSYS|CYGWIN)/.test(system)) return null
  const [name, machine = ''] = system.trim().split(' ')
  const processor = /^(x86_64|amd64)$/i.test(machine) ? 'x64' : /^(aarch64|arm64)$/i.test(machine) ? 'arm64' : null
  const [tar] = after('oyakata tar: ')
  const known = name === 'Linux' || name === 'Darwin' ? home.startsWith('/') : name === 'Windows' && !!tar
  if (!known || !processor) throw new FarError('system', system.trim())
  const has = new Set(after('oyakata has: '))
  return { target: `${name === 'Linux' ? 'linux' : name === 'Darwin' ? 'darwin' : 'win'}-${processor}`, home, ...(tar ? { tar } : {}), known: lines.includes('oyakata was here'), has: (folder) => has.has(folder) }
}

export interface FarReady {
  /** What it is, as Node names it (`process.platform` there). */
  system: 'linux' | 'darwin' | 'win32'
  /** The program to start there for a connection to the host (see src/host/connect.ts). */
  connect: string[]
  /** The mark of the host it starts. One that ran already may have another. */
  fingerprint: string
  /** The program that does the app's other jobs there (see src/host/far.ts), to be given one. */
  helper: string[]
  /** The folder there that is this app's own. */
  data: string
}

/**
 * Makes a machine ready for the host: sends what it does not have. `connect` in what it gives holds
 * for as long as the app runs, so a connection lost is made again with it and nothing is asked anew.
 */
export async function prepareFar(o: {
  start: StartFar
  /** The folder of the built scripts (host.js, connect.js, far.js, chat-worker.js, folder-worker.js, usage-worker.js). */
  scripts: string
  /** The terminal library for a Linux; that for Windows is beside it. */
  ptyDir: string
  /** Where Node's archives are kept on this computer. */
  cache: string
  get: Get
  /** This app's own, there (see farId). */
  id: string
  progress?: FarProgress
  /** False: a machine nothing was ever put on is left as it is, and told by a FarError ('first'). */
  agreed?: boolean
  quietMs?: number
}): Promise<FarReady> {
  const quietMs = o.quietMs ?? QUIET_MS
  // The code's name has the processor's part in it, so both are asked for.
  const named = (targets: FarTarget[]): { codes: Map<FarTarget, FarCode>; folders: string[] } => {
    const codes = new Map(targets.map((t) => [t, farCode(o.scripts, o.ptyDir, t)]))
    return { codes, folders: [...targets.map(nodeName), ...[...codes.values()].map((c) => c.folder)] }
  }
  let sent = named(['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'])
  const look = await runFar(o.start, ['sh', '-c', LOOK, 'sh', ...sent.folders], null, quietMs)
  let machine = readLook(look.said)
  // It answered, and not as a Linux does. 255 is ssh's own word that it did not reach it.
  if (!machine && look.code !== null && look.code !== 255) {
    sent = named(['win-x64', 'win-arm64'])
    machine = readLook((await runFar(o.start, powershell(lookWindows(sent.folders)), null, quietMs)).said)
  }
  if (!machine) throw new FarError('unreachable', told(look))
  const windows = machine.target.startsWith('win')
  if (o.agreed === false && !machine.known) throw new FarError('first', 'Nothing was put there yet')
  const node = nodeName(machine.target)
  const code = sent.codes.get(machine.target)!
  const host = `${machine.home.replace(/\/+$/, '')}/.oyakata/host`
  const part = (name: string): string => `${name}.part-${randomBytes(4).toString('hex')}`

  if (windows) {
    const { tar } = machine
    /** Opens an archive there in a folder of its name, which it gets once it is whole. */
    const take = async (name: string, given: string[], body: Readable | Buffer[], taken?: (done: number) => void): Promise<void> => {
      const to = part(name)
      const at = (what: { code: number | null; said: string; wrong: string }): void => {
        if (what.code === DOES_NOT_RUN) throw new FarError('runtime', told(what))
        if (what.code !== 0 || !what.said.includes('oyakata done')) throw new FarError('send', told(what))
      }
      at(await runFar(o.start, powershell(makePart(to)), null, quietMs))
      const opened = await runFar(o.start, [tar!, 'xf', '-', '-C', ourPath(to), ...given], body, quietMs, taken)
      if (opened.code !== 0) {
        await runFar(o.start, powershell(dropPart(to)), null, quietMs)
        throw new FarError('send', told(opened))
      }
      at(await runFar(o.start, powershell(keepPart(to, name, name === node, DOES_NOT_RUN)), null, quietMs))
    }
    if (!machine.has(node)) {
      const archive = await nodeArchive(machine.target, o.cache, o.get, o.progress)
      const total = statSync(archive).size
      await take(node, ['--strip-components', '1', `${node}/node.exe`, `${node}/LICENSE`], createReadStream(archive), (done) => o.progress?.('send', done, total))
    }
    if (!machine.has(code.folder)) await take(code.folder, [], [tarOf(new Map(Object.entries(code.files).map(([path, text]) => [path, Buffer.from(text, 'base64')])))])
    return {
      system: 'win32',
      connect: [ourPath(node, 'node.exe'), ourPath(code.folder, 'connect.js'), o.id],
      fingerprint: code.fingerprint,
      helper: [ourPath(node, 'node.exe'), ourPath(code.folder, 'far.js')],
      data: `${machine.home.replaceAll('\\', '/').replace(/\/+$/, '')}/.oyakata/data/${o.id}`,
    }
  }

  if (!machine.has(node)) {
    const archive = await nodeArchive(machine.target, o.cache, o.get, o.progress)
    const total = statSync(archive).size
    const sent = await runFar(o.start, ['sh', '-c', TAKE_NODE, 'sh', node, part(node)], createReadStream(archive), quietMs, (done) => o.progress?.('send', done, total))
    if (sent.code === DOES_NOT_RUN) throw new FarError('runtime', told(sent))
    if (sent.code !== 0 || !sent.said.includes('oyakata done')) throw new FarError('send', told(sent))
  }
  if (!machine.has(code.folder)) {
    const sent = await runFar(o.start, [`${host}/${node}/node`, '-e', TAKE_CODE, code.folder, part(code.folder)], [gzipSync(JSON.stringify(code.files))], quietMs)
    if (sent.code !== 0 || !sent.said.includes('oyakata done')) throw new FarError('send', told(sent))
  }
  return {
    system: machine.target.startsWith('darwin') ? 'darwin' : 'linux',
    connect: [`${host}/${node}/node`, `${host}/${code.folder}/connect.js`, o.id],
    fingerprint: code.fingerprint,
    helper: [`${host}/${node}/node`, `${host}/${code.folder}/far.js`],
    data: `${machine.home.replace(/\/+$/, '')}/.oyakata/data/${o.id}`,
  }
}

/**
 * This app's own name on other machines, which its host there and what that keeps go by: another
 * computer's Oyakata, or a second one on this computer, has its own. Random, and made once.
 */
export function farId(dataDir: string): string {
  const file = join(dataDir, 'far-id')
  try {
    const id = readInTime(file).trim()
    if (/^[0-9a-f]{16}$/.test(id)) return id
  } catch (err) {
    // Not made yet; one that is there is not made anew: what runs on other machines goes by it.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error("This app's name on other machines could not be read. Try again.")
  }
  const id = randomBytes(8).toString('hex')
  mkdirSync(dirname(file), { recursive: true })
  writeFileInPlaceSync(file, `${id}\n`, { backup: false, retry: false })
  return id
}
