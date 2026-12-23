// Runs on another machine, sent there with the host (see src/main/farParts.ts): what the app needs
// done there besides connecting to it. One job, then it ends:
//
//   node far.js env <ms>        says the environment of the person's own shell, started as a
//                               terminal starts it (its startup files have that long), and its own
//   node far.js files <folder>  writes and removes sessions' files (FilesJob, on its input)
//   node far.js folders [path]  tells of a folder there and those in it (FarFolders): the person's
//                               home folder unless it is given one
//   node far.js check           runs commands that only read (FarCheckJob, on its input) and tells
//                               what each printed: whether an agent is there and signed in
//   node far.js chat            reads conversations there for the chat, until its input ends: runs
//                               the chat worker sent with it (FarChatJob, then its requests)
//
// The answer is one line marked as its own (farAnswer): a sign-in script may print others before it.
// `chat` gives one for each message of the worker's. What goes wrong is told on the error output, and it ends with 1.

import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { readShellEnv } from '../main/loginShellEnv'
import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { eachLine, FAR_ANSWER, FAR_FOLDERS_MAX, type FarChatJob, type FarCheckJob, type FarChecked, type FarEnvironments, type FarFolders, type FilesJob } from '../shared/farJobs'

function answer(value: unknown): void {
  process.stdout.write(`\n${FAR_ANSWER}${JSON.stringify(value)}\n`)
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

/** What a check prints that is kept: its start. */
const CHECKED_CHARS = 64_000
/** Once it has ended, how long its output is waited for: something it left running may hold that. */
const OUTPUT_MS = 500

function checkOne([program, ...args]: string[], env: Record<string, string>, ms: number): Promise<FarChecked> {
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

async function check(): Promise<Record<string, FarChecked>> {
  const { env, commands, ms } = JSON.parse(await input()) as FarCheckJob
  return Object.fromEntries(await Promise.all(Object.entries(commands).map(async ([name, command]) => [name, await checkOne(command, env, ms)] as const)))
}

function folders(at: string): FarFolders {
  const isFolder = (path: string): boolean => {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  }
  const isGit = (path: string): boolean => existsSync(join(path, '.git'))
  try {
    // Whole, and without the links on the way: what is chosen is compared by its path later.
    const path = realpathSync(resolve(homedir(), at.replace(/^~(?=\/|$)/, homedir)))
    const names = readdirSync(path, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isFolder(join(path, e.name)))))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }))
    const more = names.length - FAR_FOLDERS_MAX
    return { path, folders: names.slice(0, FAR_FOLDERS_MAX).map((name) => ({ name, git: isGit(join(path, name)) })), ...(more > 0 ? { more } : {}), git: isGit(path) }
  } catch (err) {
    return { problem: /^(EACCES|EPERM)$/.test((err as NodeJS.ErrnoException).code ?? '') ? 'denied' : 'missing' }
  }
}

/** Ends with the connection: its input ends when that is cut, and writing to it fails. */
function chat(): Promise<void> {
  return new Promise((done, failed) => {
    let worker: Worker | null = null
    const read = eachLine((line) => {
      if (worker) return worker.postMessage(JSON.parse(line))
      const { images, machine, homes } = JSON.parse(line) as FarChatJob
      worker = new Worker(join(__dirname, 'chat-worker.js'), { env: { ...process.env, ...homes } })
      worker.on('message', answer)
      worker.on('error', failed)
      worker.on('exit', (code) => failed(new Error(`the chat worker ended with ${code}`)))
      worker.postMessage({ kind: 'images', folder: images, machine })
    })
    process.stdin.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch (err) {
        failed(err)
      }
    })
    process.stdin.on('end', done)
    process.stdout.on('error', () => done())
  })
}

async function main([job, what = '']: string[]): Promise<void> {
  if (job === 'env') answer({ plain: process.env as Record<string, string>, shell: await readShellEnv(ownShell(), process.execPath, Number(what)) } satisfies FarEnvironments)
  else if (job === 'files' && what) answer(await files(what).then(() => true))
  else if (job === 'folders') answer(folders(what))
  else if (job === 'check') answer(await check())
  else if (job === 'chat') await chat()
  else throw new Error('far.js is given one of its jobs')
}

main(process.argv.slice(2))
  .catch((err: unknown) => {
    process.stderr.write(`oyakata: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
  .then(() => {
    // The chat worker keeps the program running otherwise, and so may what a check left. The other
    // jobs end once all is written.
    if (process.argv[2] === 'chat') process.exit()
    if (process.argv[2] === 'check') process.stdout.write('', () => process.exit())
  })
