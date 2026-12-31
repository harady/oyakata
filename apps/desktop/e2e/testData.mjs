// Temporary folders for the checks, and the session hosts they leave.
//
// The app's session host runs on its own (started detached, to outlive the app when asked to), so
// a check that ends early, fails, is stopped or asks it to stay (OYAKATA_KEEP_SESSIONS) could leave
// one running, with what its terminals started. Each check makes its folders here instead:
//
// - each folder holds the process ID of the check that made it (`.e2e-owner`);
// - when that check ends, however it ends (passing, failing, Ctrl+C, an uncaught error), every
//   process that runs from or for one of its folders is ended, with all it started, by its ID,
//   and the check fails: the app and its host should have ended them already;
// - around checks in `run-all.mjs` (or at startup for a standalone check), hosts in
//   folders whose check was killed outright and could not clean up are ended too. A check still running, as one
//   in another working copy, is left alone: its folders' owner is alive;
// - a check's folders are removed when it ends, and folders left by checks that have gone (with
//   nothing running in them) when the next one starts: each holds a whole data folder and a copy of
//   the session host, a few hundred megabytes and hundreds of files the computer goes on scanning;
// - on Windows, a check's own temporary files (the empty `playwright-artifacts-*` folder each
//   launch makes, those of the app it starts) go inside its first folder, and so go with it.

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parsePs, PS_ARGS } from './processList.mjs'
import { takeTurn, wrapHeavy } from './turn.mjs'

// Enter the wrapper before a standalone check creates fixtures or starts the app.
const entry = basename(process.argv[1] ?? '')
if (entry.endsWith('.e2e.mjs') || entry === 'perf.mjs' || entry === 'perf-load.mjs' || entry === 'perf-big.mjs' || entry === 'perf-big-repo.mjs') wrapHeavy(entry)

// The folders a check makes are its own: chats started in them need no trust answer (a check of that answer deletes this from the app's environment).
process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'

// Run in a session of the app, a check has that session's name and address. A stand-in the checked app
// starts outside its sessions would take them for its own, and what the check then asks would go there.
for (const name of ['SESSION_ID', 'CLI_URL', 'CLI_RUNTIME', 'CLI_PORT_FILE']) delete process.env[`OYAKATA_${name}`]

const OWNER_FILE = '.e2e-owner'
const PREFIX = 'oyakata-e2e-'
/**
 * The computer's temporary folder, where checks make theirs (taken before a check moves its own), by its
 * real name: on a Mac it is reached through a link (/var is /private/var), and what a check compares would
 * have two names. A check of a folder reached through a link makes that link itself. A Mac's is /tmp:
 * its own for the person is so long that a socket in a check's folder passes the 104 bytes one may have.
 */
const BASE = realpathSync(process.platform === 'darwin' ? '/tmp' : tmpdir())
const mine = []
// The OS closes these connections when the check dies, even on a forced exit.
// Loopback works across platforms and survives a test removing its data folder.
// The listener and its connections must not keep the check itself running.
const ownerId = randomUUID()
const owner = createServer((socket) => {
  socket.on('error', () => {})
  socket.write(ownerId)
  socket.unref()
})
owner.listen(0, '127.0.0.1')
await once(owner, 'listening')
owner.unref()
export const SWEEP_PARENT = 'OYAKATA_E2E_SWEEP_PARENT'
export const CLEANUP_REPORT = 'OYAKATA_E2E_CLEANUP_REPORT'
/** How long something in a folder with no owner written down runs before it is taken as left over. */
const UNOWNED_AGE_S = 20 * 60

/** Removes a folder, as far as it can (a file still held is left, and taken up next time). */
/** Whether a path is a folder of its own, not a link (a junction, a symbolic link) to one elsewhere. */
const realFolder = (path) => {
  try {
    const s = lstatSync(path)
    return s.isDirectory() && !s.isSymbolicLink()
  } catch {
    return false
  }
}

const removeFolder = (folder) => {
  // Only a folder of its own: what a link in the shared temporary folder points to is not a check's.
  if (!realFolder(folder)) return
  // Everything but its owner first, and the owner last: a folder that cannot be removed whole yet
  // (something in it still held) keeps its owner, so the next check knows it as a check's and tries again.
  try {
    for (const name of readdirSync(folder)) {
      if (name !== OWNER_FILE) rmSync(join(folder, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // Something in it is still held.
  }
}

/**
 * Whether the process with a folder's owner's ID is another, started after the folder was made: the
 * owner has gone and its ID was given again (to a browser, a shell), which would keep the folder for good.
 */
function reused(owner, folder, all) {
  const p = all.find((q) => q.pid === owner)
  if (!p) return false
  try {
    const written = statSync(join(folder, OWNER_FILE)).mtimeMs
    // A minute's leeway: the start time is told in whole seconds, and the owner writes its ID just after it starts.
    return Date.now() - p.age * 1000 > written + 60_000
  } catch {
    return false
  }
}

/** How long a folder left half removed (see below) stays untouched before it is removed. */
const HALF_REMOVED_AGE_MS = 60 * 60 * 1000

/**
 * Whether a folder with no owner is one a check left half removed, before owners were removed last:
 * nothing in it but its own temporary folder, empty, untouched for an hour. Nothing else makes that shape.
 */
function halfRemoved(folder) {
  try {
    if (!realFolder(folder)) return false
    const names = readdirSync(folder)
    if (names.length !== 1 || names[0] !== 'tmp') return false
    const own = join(folder, 'tmp')
    if (!realFolder(own) || readdirSync(own).length) return false
    const touched = Math.max(statSync(folder).mtimeMs, statSync(own).mtimeMs)
    return Date.now() - touched > HALF_REMOVED_AGE_MS
  } catch {
    return false
  }
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0)
  } catch (err) {
    return err.code === 'EPERM'
  }
  // On Linux and macOS a process that has ended stays listed (a zombie) until its parent takes it up,
  // and its parent may be this very check, waiting here as it exits: one that has ended is not running.
  if (process.platform === 'darwin') {
    const out = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', timeout: 10_000 })
    // Not able to ask, it is taken as running; nothing printed, it has gone since.
    if (out.error) return true
    const stat = out.stdout.trim()
    return stat !== '' && !stat.startsWith('Z')
  }
  if (process.platform === 'linux') {
    try {
      return !/^\d+ \(.*\) [ZX] /s.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
    } catch {
      return false
    }
  }
  return true
}

/**
 * The processes with these numbers: when each began, its parent and its command line. Once one has
 * ended, Windows soon gives its number to another program: they are told apart by when they began.
 * Null when that could not be asked.
 */
export function programs(pids) {
  if (!pids.length) return []
  if (process.platform === 'linux') {
    return pids.flatMap((pid) => {
      try {
        // After the name, in brackets, which may hold anything: the state, the parent, ..., the start (the 22nd of all).
        const rest = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')
        return [{ pid, ppid: Number(rest[1]), began: rest[19], cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim() }]
      } catch {
        return []
      }
    })
  }
  if (process.platform === 'win32') {
    const query =
      '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
      `ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter '${pids.map((pid) => `ProcessId=${Number(pid)}`).join(' or ')}' | ` +
      'ForEach-Object { @{ pid = $_.ProcessId; ppid = $_.ParentProcessId; began = $_.CreationDate.ToUniversalTime().ToString("o"); cmd = "$($_.CommandLine)" } })'
    const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
    try {
      return JSON.parse(out.stdout)
    } catch {
      return null
    }
  }
  // It fails when none of them runs, which is an answer.
  const out = spawnSync('ps', ['-o', 'pid=,ppid=,lstart=,args=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 30_000 })
  if (out.error) return null
  return out.stdout.split('\n').flatMap((line) => {
    const said = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\d{4})\s+(.*)$/.exec(line)
    return said ? [{ pid: Number(said[1]), ppid: Number(said[2]), began: said[3], cmd: said[4] }] : []
  })
}

/** Those of `before` (see programs) that run still. One that cannot be told from another is taken as running. */
export function runningStill(before) {
  const there = before.filter(({ pid }) => alive(pid))
  if (!there.length) return []
  const now = programs(there.map(({ pid }) => pid))
  return now ? there.filter((was) => now.some((p) => p.pid === was.pid && p.began === was.began)) : there
}

/**
 * Every process with its parent and command line (those it may not read, without one); null when
 * the list could not be had (timed out, failed), so nothing is taken as no longer running.
 */
function processes() {
  if (process.platform === 'win32') {
    const out = spawnSync(
      'powershell.exe',
      [
        '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
        '$processes = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine,CreationDate; $now = Get-Date; ' +
        '$processes | Select-Object ProcessId,ParentProcessId,CommandLine,@{n="Age";e={[int]($now - $_.CreationDate).TotalSeconds}} | ConvertTo-Json -Compress',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
    )
    if (out.error || out.status !== 0) return null
    try {
      return [JSON.parse(out.stdout)].flat().map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, cmd: p.CommandLine ?? '', age: p.Age ?? 0 }))
    } catch {
      return null
    }
  }
  const out = spawnSync('ps', PS_ARGS, { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 })
  if (out.error || out.status !== 0) return null
  return parsePs(out.stdout ?? '')
}

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)
const within = (cmd, folder) => {
  const c = process.platform === 'win32' ? cmd.toLowerCase() : cmd
  const f = process.platform === 'win32' ? folder.toLowerCase() : folder
  return c.includes(f + '\\') || c.includes(f + '/') || c.includes(f + '"') || c.endsWith(f) || c.includes(f + ' ')
}

/** Ends some processes and everything they started. */
function endTrees(pids) {
  if (!pids.length) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', ...pids.flatMap((pid) => ['/PID', String(pid)])], { stdio: 'ignore', windowsHide: true, timeout: 60_000 })
    return
  }
  // Every process under them too (as taskkill /T does): the session host is started in a group of
  // its own, and the app's helpers do not always end with it.
  const all = processes() ?? []
  const under = new Set(pids)
  for (let grew = true; grew; ) {
    grew = false
    for (const p of all) {
      if (!under.has(p.pid) && under.has(p.ppid)) {
        under.add(p.pid)
        grew = true
      }
    }
  }
  for (const pid of under) {
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, 'SIGKILL')
      } catch {
        // Ended already, or not a group.
      }
    }
  }
}

/** Processes running from or for these folders, the topmost of each tree (not this one). */
function runningIn(folders, all = processes() ?? []) {
  const inside = all.filter((p) => p.pid !== process.pid && folders.some((f) => within(p.cmd, f)))
  const ids = new Set(inside.map((p) => p.pid))
  return inside.filter((p) => !ids.has(p.ppid))
}

/** Ends what runs in these folders; returns what was found and what is still there after. */
function endIn(folders) {
  if (!folders.length) return { found: [], left: [] }
  const all = processes()
  // What runs could not be told: say so, so the folders are not removed under it.
  if (!all) return { found: [], left: [], unknown: true }
  const found = runningIn(folders, all)
  if (!found.length) return { found, left: [], snapshot: all }
  endTrees(found.map((p) => p.pid))
  const deadline = Date.now() + 10_000
  let left = found.filter((p) => alive(p.pid))
  while (left.length && Date.now() < deadline) {
    // Waited for in place: this runs as the process exits, when no timer would fire.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
    left = left.filter((p) => alive(p.pid))
  }
  return { found, left }
}

const describe = (ps) => ps.map((p) => `${p.pid} ${p.cmd.slice(0, 160)}`).join('\n  ')

/**
 * Ends the session hosts (and what they run) of checks that have gone: in a folder of ours whose
 * owner is no longer running, or, for folders made before owners were written down, whose app (the
 * host's parent) is gone. Returns how many it ended, or null when the process list was unavailable.
 */
export function endLeftovers(all = processes()) {
  // Not knowing what runs, nothing is taken as left over: the next check tries again.
  if (!all) return null
  const byPid = new Map(all.map((p) => [p.pid, p]))
  // The folders of ours that something runs for, found from the processes: a check removes its
  // folders as it ends, and what it left must be found even then.
  const base = BASE
  const pattern = new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/](${PREFIX}[^\\\\/"\\s]*)`, process.platform === 'win32' ? 'i' : '')
  const folders = new Set()
  for (const p of all) {
    const m = pattern.exec(p.cmd)
    if (m && p.pid !== process.pid) folders.add(join(base, m[1]))
  }
  const orphaned = []
  for (const folder of folders) {
    if (mine.some((f) => same(f, folder))) continue
    let owner = 0
    try {
      owner = Number(readFileSync(join(folder, OWNER_FILE), 'utf8').trim()) || 0
    } catch {
      // Removed already, made before owners were written down, or not one of ours.
    }
    if (owner && alive(owner)) continue
    const found = runningIn([folder], all)
    // With no owner known (a check from before owners were written down, which may still be
    // running), only what has lost its app (its parent) and has run a good while is taken as left
    // over: a check may close its app and start it again, with the host waiting meanwhile.
    const gone = owner ? found : found.filter((p) => !byPid.has(p.ppid) && p.age > UNOWNED_AGE_S)
    if (gone.length) orphaned.push(...gone)
  }
  if (orphaned.length) {
    console.log(`Ending ${orphaned.length} process(es) left by checks that have gone:\n  ${describe(orphaned)}`)
    endTrees(orphaned.map((p) => p.pid))
  }
  removeLeftFolders(all)
  return orphaned.length
}

/**
 * Removes the folders of checks that have gone (the owner written in them is no longer running) and
 * that nothing runs in. One with no owner written is left. One that something ran in a moment ago is
 * left for the next time, when it has ended.
 */
function removeLeftFolders(all) {
  let names
  try {
    names = readdirSync(BASE).filter((name) => name.startsWith(PREFIX) && name !== `${PREFIX}turns`)
  } catch {
    return
  }
  let removed = 0
  for (const name of names) {
    const folder = join(BASE, name)
    if (mine.some((f) => same(f, folder))) continue
    let owner = 0
    try {
      owner = Number(readFileSync(join(folder, OWNER_FILE), 'utf8').trim()) || 0
    } catch {
      // Made before owners were written down, just now by a check yet to write it, or not a
      // check's at all: the temporary folder is shared, so only one known to be a check's is removed.
    }
    if (!owner) {
      // Not while anything runs in it (or with it as its own temporary folder), whatever its age.
      if (halfRemoved(folder) && !runningIn([folder], all).length) {
        removeFolder(folder)
        removed++
      }
      continue
    }
    try {
      if (!statSync(folder).isDirectory() || (alive(owner) && !reused(owner, folder, all))) continue
    } catch {
      continue
    }
    if (runningIn([folder], all).length) continue
    removeFolder(folder)
    removed++
  }
  if (removed) console.log(`Removed ${removed} folder(s) left by checks that have gone.`)
}

/** The end of the app's log in a check's data folder (see main/appLog.ts), or null when it wrote none. */
export function appLogEnd(folder, lines = 40) {
  const file = join(folder, 'logs', 'main.log')
  if (!existsSync(file)) return null
  return readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).slice(-lines).join('\n')
}

/** Says the end of the app's log of a check that failed: what the app saw, which the check's own lines may not. */
export function sayAppLogEnd(folder) {
  const end = appLogEnd(folder)
  if (end) console.log(`--- The end of the app's log (${basename(folder)}):\n${end}\n---`)
}

let cleaned = false
function cleanUp(code) {
  if (cleaned) return
  cleaned = true
  if ((typeof code === 'number' && code !== 0) || (process.exitCode ?? 0) !== 0) for (const folder of mine) sayAppLogEnd(folder)
  const { found, left, unknown, snapshot } = endIn(mine)
  // The app ends its host when it goes, and the host ends itself when the app is gone: one still
  // running when the check ends means that failed (or the check did not close its app).
  if (found.length) {
    console.log(`FAIL processes this check started were still running when it ended (ended now):\n  ${describe(found)}`)
    process.exitCode = 1
  }
  if (left.length) {
    console.log(`FAIL processes this check started are still running after being ended:\n  ${describe(left)}`)
    process.exitCode = 1
  }
  // Also when the check removed them itself (then there is nothing to do) or ended before it could.
  // Not knowing what runs in them, they are left: a later check removes them once nothing does.
  if (unknown) {
    console.log('Could not list the processes, so this check\'s folders are left for a later check to remove.')
    return
  }
  // Nor is one removed under any process still running in it after being ended (a child whose
  // parent ended first among them): looked at again, all of them, not only the topmost.
  const now = left.length || found.length ? processes() : []
  if (!now) {
    console.log('Could not list the processes, so this check\'s folders are left for a later check to remove.')
    return
  }
  for (const folder of mine) {
    if (now.some((p) => p.pid !== process.pid && within(p.cmd, folder))) continue
    removeFolder(folder)
  }
  const report = process.env[CLEANUP_REPORT]
  if (report && snapshot && mine.every((folder) => !existsSync(folder)) && endLeftovers(snapshot) === 0) {
    // The child and the runner check the same processes. Reuse the child's snapshot when
    // there was nothing to end and both the child's files and abandoned checks were swept.
    try {
      writeFileSync(report, String(process.pid))
    } catch {
      // The runner can still do its own sweep.
    }
  }
}

let watching = false
function watch() {
  if (watching) return
  watching = true
  process.on('exit', cleanUp)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try {
      process.on(signal, () => {
        cleanUp()
        process.exit(130)
      })
    } catch {
      // Not a signal on this system.
    }
  }
  // A clean sweep by the runner also serves as the next child's startup sweep.
  // A standalone check or one after an incomplete sweep checks again before starting.
  if (process.env[SWEEP_PARENT] !== String(process.ppid)) endLeftovers()
}

/**
 * What a check that starts the app itself (not through Playwright) passes it first: run as root on
 * Linux (a container, a WSL distro), Electron starts only without its sandbox. Playwright passes
 * this flag by itself.
 */
export const rootArgs = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []

/**
 * A new temporary folder for a check (`oyakata-e2e-<label><random>`), whose leftover processes are
 * ended when the check ends.
 */
export function tempFolder(label = '') {
  // A check run on its own waits for its turn here (see turn.mjs); within run-all it has one.
  takeTurn(basename(process.argv[1] ?? 'check'))
  watch()
  const folder = mkdtempSync(join(BASE, PREFIX + label))
  writeFileSync(join(folder, OWNER_FILE), String(process.pid))
  mine.push(folder)
  process.env.OYAKATA_E2E_OWNER_PORT = String(owner.address().port)
  process.env.OYAKATA_E2E_OWNER_ID = ownerId
  if (mine.length === 1 && process.platform === 'win32') {
    // This check's temporary files, and those of the app it starts with its environment, go with
    // its folder. Playwright leaves an empty folder in the temporary folder at each launch.
    const own = join(folder, 'tmp')
    mkdirSync(own)
    process.env.TEMP = own
    process.env.TMP = own
  }
  return folder
}

/**
 * Leaves a word in a file for a stand-in that looks for the file, reads it and removes it. Put in
 * place whole: written there, it could be read before the word is in it, and the cue be lost. One
 * the stand-in has not taken yet is waited for, for a while: put in its place, this one would lose it.
 */
export function giveCue(file, what) {
  const aside = `${file}.new`
  const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
  for (const end = Date.now() + 5_000; existsSync(file) && Date.now() < end; ) pause()
  writeFileSync(aside, what)
  // Windows refuses for the moment the stand-in has the cue before it open.
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(aside, file)
    } catch (err) {
      if (tries >= 100 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err
      pause()
    }
  }
}

/**
 * Closes a launched app, with a limit. A close that never finishes would hold a check until the
 * runner cuts it off with nothing to go on, so past the limit this writes down what the app was
 * left with (its windows, the processes under it) and ends it by its ID, with all it started.
 * Returns whether it closed by itself.
 * `leaves`: it leaves something running on purpose, which holds what the app had open here (what
 * keeps WSL up: see src/main/wslHold.ts). Playwright waits for those too, so the app's own end is
 * what counts, and its streams are let go of.
 */
export async function closeApp(app, label = 'app', limitMs = 30_000, { leaves = false } = {}) {
  let timer
  const main = app.process()
  const ended = main.exitCode !== null || main.signalCode !== null ? Promise.resolve() : new Promise((done) => main.once('exit', done))
  const gaveUp = Symbol('gaveUp')
  const all = app.close().then(() => 'closed', () => 'closed')
  const closing = !leaves ? all : ended.then(() => main.stdio.forEach((stream) => stream?.destroy()))
  const result = await Promise.race([closing, new Promise((resolveLimit) => (timer = setTimeout(() => resolveLimit(gaveUp), limitMs)))])
  clearTimeout(timer)
  if (result !== gaveUp) return true
  const { pid, exitCode, signalCode } = main
  // Ended itself, it is something it started that keeps its output open.
  const how = exitCode === null && signalCode === null ? 'still running' : `ended (${exitCode ?? signalCode})`
  const lines = [`closeApp(${label}): the app did not close within ${limitMs} ms; pid ${pid}, ${how}`]
  try {
    lines.push(`windows left: ${app.windows().map((page) => (page.isClosed() ? '(closed)' : page.url().slice(0, 80))).join(' | ') || 'none'}`)
  } catch (error) {
    lines.push(`windows left: unknown (${error?.message})`)
  }
  if (process.platform === 'win32' && pid) {
    const query = `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${pid} } | ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`
    const found = spawnSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8', timeout: 15_000, windowsHide: true })
    const kids = (found.stdout || '').split(/\r?\n/).map((l) => l.trim().slice(0, 200)).filter(Boolean)
    lines.push(`children of ${pid}: ${kids.length ? '' : 'none'}`, ...kids)
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15_000 })
  } else if (pid) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  console.log(lines.join('\n'))
  return false
}

// The app lists and shows what it finds in the agents' own folders (conversations, the folders
// they were held in), and a check's screenshots can be seen by anyone. So a check never looks in
// this computer's: each agent's folder is in one of the check's own, which goes when it does.
// A check that needs something in one names its own. Last in this file: tempFolder uses the rest.
if (entry.endsWith('.mjs') && entry !== 'run-all.mjs') {
  const homes = tempFolder('homes-')
  for (const [name, folder] of [['CLAUDE_CONFIG_DIR', 'claude'], ['CODEX_HOME', 'codex'], ['GROK_HOME', 'grok'], ['OYAKATA_ANTIGRAVITY_HOME', 'antigravity'], ['OYAKATA_SCRATCH_ROOT', 'scratch']]) {
    process.env[name] = join(homes, folder)
  }
}
