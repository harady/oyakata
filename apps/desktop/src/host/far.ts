// Runs on another machine, sent there with the host (see src/main/farParts.ts): what the app needs
// done there besides connecting to it. One job, then it ends:
//
//   node far.js env <ms> <folder>
//                               says the environment of the person's own shell, started as a
//                               terminal starts it (its startup files have that long), and its own.
//                               On Windows only its own: programs get what the system keeps there.
//                               And this machine's own word, kept in that folder (see ownWord)
//   node far.js files <folder>  writes and removes sessions' files (FilesJob, on its input)
//   node far.js file <folder> <name> <bytes>
//                               writes its input to a file there and tells its path; the name is
//                               in base64url, and an input of another length was cut off
//   node far.js folders [path]  tells of a folder there and those in it (FarFolders): the person's
//                               home folder unless it is given one
//   node far.js check           runs commands that only read (FarCheckJob, on its input) and tells
//                               what each printed: whether an agent is there and signed in
//   node far.js program         makes a command (FarProgramJob, on its input) the program that
//                               starts it without a shell, as pipeCommand.ts does here (FarProgram)
//   node far.js tidy <folder> <name>...  removes the copies in that folder that nothing uses any
//                               more: not those named, which are the app's now
//   node far.js port <n>        tells the address of this machine's own a server answers at by that
//                               port: 127.0.0.1, ::1, or null when none does
//   node far.js wait <n> <address>
//                               waits until its input ends, once it has answered: a port led here
//                               lasts as long (see src/main/farPorts.ts). For each line it is sent, it
//                               tells whether a server still answers there
//   node far.js folder          reads the sessions' folders there for the app's panels, until its input
//                               ends: runs the folder worker sent with it (FarFolderJob, then its requests)
//   node far.js chat            reads conversations there for the chat, until its input ends: runs
//                               the chat worker sent with it (FarChatJob, then its requests)
//   node far.js usage           counts what the conversations there used, until its input ends: runs the
//                               usage worker sent with it (FarUsageJob, then its requests)
//   node far.js run             runs a program there with its input and output led to the app, until its
//                               own input ends (FarRunJob, then FarRunInput; see farRun.ts)
//
// The answer is one line marked as its own (farAnswer): a sign-in script may print others before it.
// `chat`, `folder` and `usage` give one for each message of the worker's, and `run` for each piece the program prints. What goes wrong is told on the error output, and it ends with 1.

import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, opendirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { homedir, setPriority, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Worker } from 'node:worker_threads'
import { readShellEnv } from '../main/loginShellEnv'
import { killTree } from '../shared/childEnd'
import { spawnHidden, spawnSyncHidden } from '../shared/hiddenChild'
import { wordsCommand } from '../main/pipeCommand'
import type { FarFolderJob } from '../shared/farFolderJobs'
import { runProgram } from './farRun'
import { COPIES_FILE, eachLine, FAR_ANSWER, FAR_FOLDERS_MAX, type CopiesUsed, type FarChatJob, type FarCheckJob, type FarChecked, type FarEnvironments, type FarFolders, type FarProgram, type FarProgramJob, type FarUsageJob, type FilesJob } from '../shared/farJobs'

/** In ASCII: PowerShell reads what a program prints in the code page of its console. */
function answer(value: unknown): void {
  const text = JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  process.stdout.write(`\n${FAR_ANSWER}${text}\n`)
}

function ownShell(): string {
  try {
    const { shell } = userInfo()
    if (shell) return shell
  } catch {
    // Not in the list of users (a container started for any user, say).
  }
  return process.env.SHELL || '/bin/sh'
}

async function input(): Promise<string> {
  let text = ''
  for await (const piece of process.stdin.setEncoding('utf8')) text += piece as string
  return text
}

async function files(folder: string): Promise<void> {
  const job = JSON.parse(await input()) as FilesJob
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  if (job.only) for (const name of readdirSync(folder)) if (!job.only.includes(name)) await rm(join(folder, name), { recursive: true, force: true })
  if (!job.put) return
  const to = join(folder, job.put.id)
  mkdirSync(to, { recursive: true, mode: 0o700 })
  for (const [name, file] of Object.entries(job.put.files)) {
    // Whole or not at all: an agent may be reading the one before.
    const part = join(to, `${name}.part`)
    writeFileSync(part, file.text, { mode: file.run ? 0o700 : 0o600 })
    renameSync(part, join(to, name))
  }
}

async function file(folder: string, name: string, bytes: number): Promise<string> {
  const to = join(folder, basename(name))
  const part = `${to}.part`
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  await pipeline(process.stdin, createWriteStream(part, { mode: 0o600 }))
  // A connection cut ends the input too.
  if (statSync(part).size !== bytes) {
    await rm(part, { force: true })
    throw new Error('the file did not come whole')
  }
  renameSync(part, to)
  return to
}

/** What a check prints that is kept: its start. */
const CHECKED_CHARS = 64_000
/** Once it has ended, how long its output is waited for: something it left running may hold that. */
const OUTPUT_MS = 500

/** On Windows an agent's name may be that of a script which starts it, as npm writes them. */
function startedAs(command: string[], env: Record<string, string>): string[] | FarChecked {
  if (process.platform !== 'win32') return command
  try {
    const { file, args } = wordsCommand(command, env)
    return [file, ...args]
  } catch (err) {
    const output = err instanceof Error ? err.message : String(err)
    return { ...(output === `${command[0]} was not found` ? { missing: true as const } : {}), code: null, output }
  }
}

function checkOne(command: string[], env: Record<string, string>, ms: number): Promise<FarChecked> {
  const words = startedAs(command, env)
  if (!Array.isArray(words)) return Promise.resolve(words)
  const [program, ...args] = words
  return new Promise((done) => {
    let output = ''
    let timedOut = false
    const child = spawnHidden(program!, args, { env: { ...env, NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child, { group: true })
    }, ms)
    const take = (text: string): void => void (output = (output + text).slice(0, CHECKED_CHARS))
    child.stdout!.setEncoding('utf8').on('data', take)
    child.stderr!.setEncoding('utf8').on('data', take)
    const over = (r: FarChecked): void => {
      clearTimeout(timer)
      done(r)
    }
    child.on('error', (err: NodeJS.ErrnoException) => over(err.code === 'ENOENT' ? { missing: true, code: null, output: '' } : { code: null, output: err.message }))
    const ended = (code: number | null): void => over({ code, output, ...(timedOut ? { timedOut } : {}) })
    child.on('close', ended)
    child.on('exit', (code) => setTimeout(ended, OUTPUT_MS, code))
  })
}

function programOf(words: string[], env: NodeJS.ProcessEnv): FarProgram {
  try {
    // A file written by hand is not read for what it starts: what else it does would be left out.
    return wordsCommand(words, env)
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

async function program(): Promise<FarProgram> {
  const { words, env } = JSON.parse(await input()) as FarProgramJob
  return programOf(words, env)
}

async function check(): Promise<Record<string, FarChecked>> {
  const { env, commands, ms } = JSON.parse(await input()) as FarCheckJob
  return Object.fromEntries(await Promise.all(Object.entries(commands).map(async ([name, command]) => [name, await checkOne(command, env, ms)] as const)))
}

/** Those Windows itself makes and hides, left out even when it does not answer (see hiddenOnWindows). */
const HIDDEN_ON_WINDOWS = /^(?:\$.*|AppData|ProgramData|System Volume Information)$/i

/**
 * The folders in `path` that Windows hides, by name, as Node does not tell them from others. Most
 * are links under old names of its own folders (`Application Data`, some named in the language of
 * the system), which an administrator can open over SSH. None when it does not answer.
 */
function hiddenOnWindows(path: string): Set<string> {
  // cmd.exe cannot work in a network folder: it would list one of its own.
  if (path.startsWith('\\\\')) return new Set()
  // By its whole path: one of that name in the folder listed is never run. /u: names in UTF-16.
  const cmd = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
  const said = spawnSyncHidden(cmd, ['/d', '/u', '/c', 'dir /b /a:hd'], { cwd: path, timeout: 5000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  return new Set(said.stdout?.toString('utf16le').split('\r\n').filter(Boolean))
}

function folders(at: string): FarFolders {
  const isFolder = (path: string): boolean => {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  }
  // Windows keeps links under old names of its folders (`Application Data`), which nobody may list.
  const opens = (path: string): boolean => {
    try {
      opendirSync(path).closeSync()
      return true
    } catch {
      return false
    }
  }
  const isGit = (path: string): boolean => existsSync(join(path, '.git'))
  const windows = process.platform === 'win32'
  if (windows && at === '/') {
    const drives = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:`).filter((drive) => isFolder(`${drive}\\`))
    return { path: '/', folders: drives.map((name) => ({ name, git: false })), git: false, drives: true }
  }
  try {
    // Whole, and without the links on the way: what is chosen is compared by its path later.
    // (A drive alone would be the folder it was last left in.)
    const path = realpathSync(resolve(homedir(), at.replace(/^~(?=[\\/]|$)/, homedir).replace(/^[a-z]:$/i, '$&/')))
    const all = readdirSync(path, { withFileTypes: true })
    const hidden = windows ? hiddenOnWindows(path) : null
    const names = all
      .filter((e) => !e.name.startsWith('.') && !(hidden && (hidden.has(e.name) || HIDDEN_ON_WINDOWS.test(e.name))) && (e.isDirectory() || (e.isSymbolicLink() && (windows ? opens : isFolder)(join(path, e.name)))))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }))
    const more = names.length - FAR_FOLDERS_MAX
    return { path: windows ? path.replaceAll('\\', '/') : path, folders: names.slice(0, FAR_FOLDERS_MAX).map((name) => ({ name, git: isGit(join(path, name)) })), ...(more > 0 ? { more } : {}), git: isGit(path) }
  } catch (err) {
    return { problem: /^(EACCES|EPERM)$/.test((err as NodeJS.ErrnoException).code ?? '') ? 'denied' : 'missing' }
  }
}

/** A copy not asked for in this time is taken for one no Oyakata uses: each says so of its own, each time it starts. */
const UNUSED_MS = 30 * 24 * 60 * 60 * 1000
/** One that was never whole: what sent it is long gone. */
const PART_MS = 24 * 60 * 60 * 1000

/** What the programs running there were started with, to see which copies they use. Only the person's own can be read. */
function running(): string {
  if (process.platform === 'darwin') {
    const said = spawnSyncHidden('ps', ['-xwwo', 'args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    // Not told, none is taken for unused.
    if (said.error || said.status !== 0) throw said.error ?? new Error(`ps ended with ${said.status}`)
    return String(said.stdout)
  }
  let all = ''
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    try {
      all += `${readFileSync(`/proc/${pid}/cmdline`, 'utf8')}\0`
    } catch {
      // Ended meanwhile, or another person's.
    }
  }
  return all
}

/** The same on Windows, as the hosts there noted it when they were started (see startAway in connect.ts). */
function runningOnWindows(data: string): string {
  let all = ''
  for (const id of existsSync(data) ? readdirSync(data) : []) {
    let used: CopiesUsed
    try {
      used = JSON.parse(readFileSync(join(data, id, COPIES_FILE), 'utf8')) as CopiesUsed
    } catch {
      continue // None was started for that app.
    }
    try {
      process.kill(used.pid, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') continue
    }
    for (const name of used.copies) all += `/${name}/\n`
  }
  return all
}

/** Gives the names of those removed. Another computer's Oyakata of another version may have its own copies in the same folder. */
async function tidy(at: string, own: string[]): Promise<string[]> {
  const folder = resolve(homedir(), at)
  const now = new Date()
  for (const name of own) utimesSync(join(folder, name), now, now)
  const old = readdirSync(folder).filter((name) => {
    if (own.includes(name) || !/^(code-[0-9a-f]|node-v\d)/.test(name)) return false
    return now.getTime() - statSync(join(folder, name)).mtimeMs > (name.includes('.part-') ? PART_MS : UNUSED_MS)
  })
  if (!old.length) return []
  const used = process.platform === 'win32' ? runningOnWindows(join(folder, '..', 'data')) : running()
  const unused = old.filter((name) => !used.includes(`/${name}/`))
  for (const name of unused) await rm(join(folder, name), { recursive: true, force: true })
  return unused
}

/** A worker told that the app is gone ends by itself (see folderServe.ts): this is for one that does not. */
const FINISH_MS = 10 * 60_000

/**
 * Runs a worker sent with this program, and passes on each line it is given and each message it
 * says. `started` gets the first line. Ends with the connection: its input ends when that is cut,
 * and writing to it fails. `finish`: the worker is told of that end, and ends itself once it has
 * finished what it is at.
 */
function runWorker(started: (line: string) => Worker, finish = false): Promise<void> {
  return new Promise((done, failed) => {
    let worker: Worker | null = null
    const read = eachLine((line) => {
      if (worker) return worker.postMessage(JSON.parse(line))
      worker = started(line)
      worker.on('message', answer)
      worker.on('error', failed)
      worker.on('exit', (code) => failed(new Error(`the worker ended with ${code}`)))
    })
    process.stdin.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch (err) {
        failed(err)
      }
    })
    let ending = false
    const end = (): void => {
      if (!finish || !worker) return done()
      if (ending) return
      ending = true
      worker.removeAllListeners('exit').once('exit', () => done())
      worker.postMessage({ ended: true })
      setTimeout(done, FINISH_MS)
    }
    process.stdin.on('end', end)
    process.stdout.on('error', end)
  })
}

const chat = (): Promise<void> => runWorker((line) => {
  const { images, machine, homes } = JSON.parse(line) as FarChatJob
  const worker = new Worker(join(__dirname, 'chat-worker.js'), { env: { ...process.env, ...homes } })
  worker.postMessage({ kind: 'images', folder: images, machine })
  return worker
})

const folder = (): Promise<void> => runWorker((line) => new Worker(join(__dirname, 'folder-worker.js'), { env: (JSON.parse(line) as FarFolderJob).env }), true)

/** What works there goes before it. */
const USAGE_PRIORITY = 15

const usage = (): Promise<void> => runWorker((line) => {
  const { homes, timeZone } = JSON.parse(line) as FarUsageJob
  process.env.TZ = timeZone
  try {
    setPriority(USAGE_PRIORITY)
  } catch {
    // Not allowed there: its pace holds it back all the same.
  }
  return new Worker(join(__dirname, 'usage-worker.js'), { env: { ...process.env, ...homes } })
})

/** Whether a server here takes a connection at this address. */
function serves(port: number, address: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: address })
    const end = (is: boolean): void => {
      socket.destroy()
      done(is)
    }
    socket.setTimeout(3_000, () => end(false))
    socket.once('connect', () => end(true))
    socket.once('error', () => end(false))
  })
}

/** The first of them that does: Windows takes two seconds to say that nothing listens at the other. */
function servedAt(port: number): Promise<string | null> {
  const found = ['127.0.0.1', '::1'].map(async (address) => ((await serves(port, address)) ? address : Promise.reject(new Error(address))))
  return Promise.any(found).catch(() => null)
}

/**
 * A random word this machine keeps in `folder`, made once: one set up anew, or another that now
 * answers to the same name, has another (see src/main/machineIdentity.ts). Null when it can keep none.
 */
function ownWord(folder: string): string | null {
  const at = resolve(homedir(), folder)
  const file = join(at, 'machine-word')
  try {
    mkdirSync(at, { recursive: true })
    writeFileSync(file, `${randomUUID()}\n`, { flag: 'wx' })
  } catch {
    // It has one already, or cannot have one: told apart by reading.
  }
  try {
    const word = readFileSync(file, 'utf8').trim()
    return /^[0-9a-f-]{36}$/.test(word) ? word : null
  } catch {
    return null
  }
}

async function main([job, what = '', ...more]: string[]): Promise<void> {
  if (job === 'env') answer({ plain: process.env as Record<string, string>, shell: process.platform === 'win32' ? null : await readShellEnv(ownShell(), process.execPath, Number(what)), word: more[0] ? ownWord(more[0]) : null } satisfies FarEnvironments)
  else if (job === 'files' && what) answer(await files(what).then(() => true))
  else if (job === 'file' && what && (more.length === 2 || more.length === 3)) {
    // Who this is comes first: the file is sent once that is known (see putFarFile in src/main/farSession.ts).
    if (more[2]) answer({ word: ownWord(more[2]) })
    answer(await file(what, Buffer.from(more[0]!, 'base64url').toString(), Number(more[1])))
  }
  else if (job === 'folders') answer(folders(what))
  else if (job === 'check') answer(await check())
  else if (job === 'program') answer(await program())
  // Asked by the PowerShell of a terminal (see asProgram in src/main/machineSessions.ts), with its own environment.
  else if (job === 'named' && what) answer(programOf([what], process.env))
  else if (job === 'tidy' && what) answer(await tidy(what, more))
  else if (job === 'chat') await chat()
  else if (job === 'folder') await folder()
  else if (job === 'usage') await usage()
  else if (job === 'run') await runProgram(process.stdin, answer)
  else if (job === 'port') answer(await servedAt(Number(what)))
  else if (job === 'wait' && more.length === 1) {
    answer(true)
    for await (const piece of process.stdin.setEncoding('utf8')) if (String(piece).includes('\n')) answer(await serves(Number(what), more[0]!))
  }
  else throw new Error('far.js is given one of its jobs')
}

/** On Windows, a word a shell there would read otherwise comes packed (see windowsWord in src/main/farWindows.ts). */
const jobWords = process.argv.slice(2).map((word) => (process.platform === 'win32' && word.startsWith('b64:') ? Buffer.from(word.slice(4), 'base64url').toString() : word))

main(jobWords)
  .catch((err: unknown) => {
    process.stderr.write(`oyakata: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
  .then(() => {
    // A worker keeps the program running otherwise, and so may what a check left. The other jobs end
    // once all is written.
    if (process.argv[2] === 'chat' || process.argv[2] === 'folder' || process.argv[2] === 'usage') process.exit()
    if (process.argv[2] === 'check' || process.argv[2] === 'run') process.stdout.write('', () => process.exit())
  })
