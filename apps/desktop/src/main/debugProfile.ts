// `oyakata debug profile`: where the app's time goes, measured for a while as it is used, to find
// what makes it heavy where a test does not. Kept in the logs folder, for a person or an agent to
// read; nothing of a conversation is kept: function names and the app's own script addresses (CPU),
// file paths with counts and sizes (reads), and message kinds with counts and sizes (between the
// window and the main process).
//
// Measuring costs a little while it runs: the CPU is sampled every millisecond, and each file read
// and each message is counted. When nothing is measured, the only cost is one check per message.

import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import fs from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import inspector from 'node:inspector'
import { join } from 'node:path'
import { pruneProfileFolders } from './profileFolders'

interface Profile {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]
  samples?: number[]
  timeDeltas?: number[]
}

interface Tally {
  count: number
  bytes: number
}

interface Run {
  reads: Map<string, Tally>
  /** Messages by direction and kind ("to main: chat:watch"). */
  messages: Map<string, Tally>
  /** Which file each open file number is, for reads by number. */
  fds: Map<number, string>
}

/** The run measuring now, if any. */
let run: Run | null = null

function add(map: Map<string, Tally>, key: string, bytes: number): void {
  const t = map.get(key)
  if (t) {
    t.count++
    t.bytes += bytes
  } else map.set(key, { count: 1, bytes })
}

/** About how large a value is as it is sent (a string's length, a buffer's bytes, else as JSON). */
function sizeOf(values: readonly unknown[]): number {
  let n = 0
  for (const v of values) {
    if (typeof v === 'string') n += v.length
    else if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) n += v.byteLength
    else if (v !== undefined && v !== null) {
      try {
        n += JSON.stringify(v)?.length ?? 0
      } catch {
        // Not sendable as JSON; its size is not counted.
      }
    }
  }
  return n
}

// Every handler the window calls (`ipcMain.handle`) is counted while a run measures. Set up as this
// module loads, before the handlers are set up (see index.ts).
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) =>
  handle(channel, (event, ...args) => {
    if (run) add(run.messages, `to main (invoke): ${channel}`, sizeOf(args))
    return listener(event, ...args)
  })

const pathOf = (p: unknown): string => (typeof p === 'string' ? p : p instanceof URL ? p.pathname : Buffer.isBuffer(p) ? p.toString() : typeof p === 'number' ? (run?.fds.get(p) ?? `(file number ${p})`) : '(unknown)')

/** Counts file reads for a run; returns how to stop. Patches the module's functions as called. */
function countReads(r: Run): () => void {
  const undo: (() => void)[] = []
  const wrap = <K extends string>(target: Record<K, any>, name: K, make: (original: any) => any) => {
    const original = target[name]
    if (typeof original !== 'function') return
    target[name] = make(original)
    undo.push(() => (target[name] = original))
  }
  const bytesOf = (v: unknown) => (typeof v === 'string' ? Buffer.byteLength(v) : v && typeof v === 'object' && 'byteLength' in v ? Number((v as ArrayBufferView).byteLength) : 0)
  wrap(fs, 'openSync', (o) => function (this: unknown, p: unknown, ...rest: unknown[]) {
    const fd = o.call(this, p, ...rest)
    r.fds.set(fd, pathOf(p))
    add(r.reads, `open ${pathOf(p)}`, 0)
    return fd
  })
  wrap(fs, 'closeSync', (o) => function (this: unknown, fd: number, ...rest: unknown[]) {
    r.fds.delete(fd)
    return o.call(this, fd, ...rest)
  })
  wrap(fs, 'readSync', (o) => function (this: unknown, fd: number, ...rest: unknown[]) {
    const n = o.call(this, fd, ...rest)
    add(r.reads, `read ${pathOf(fd)}`, typeof n === 'number' ? n : 0)
    return n
  })
  wrap(fs, 'readFileSync', (o) => function (this: unknown, p: unknown, ...rest: unknown[]) {
    const data = o.call(this, p, ...rest)
    add(r.reads, `readFile ${pathOf(p)}`, bytesOf(data))
    return data
  })
  wrap(fs, 'readFile', (o) => function (this: unknown, p: unknown, ...rest: any[]) {
    const done = rest.pop()
    return o.call(this, p, ...rest, (err: unknown, data: unknown) => {
      if (!err) add(r.reads, `readFile ${pathOf(p)}`, bytesOf(data))
      done(err, data)
    })
  })
  wrap(fs.promises, 'readFile', (o) => async function (this: unknown, p: unknown, ...rest: unknown[]) {
    const data = await o.call(this, p, ...rest)
    add(r.reads, `readFile ${pathOf(p)}`, bytesOf(data))
    return data
  })
  wrap(fs.promises, 'open', (o) => async function (this: unknown, p: unknown, ...rest: unknown[]) {
    add(r.reads, `open ${pathOf(p)}`, 0)
    const handle = await o.call(this, p, ...rest)
    // What is read through the opened file, counted on this handle only (made during the run).
    const read = handle.read
    handle.read = async function (this: unknown, ...args: unknown[]) {
      const result = await read.apply(this, args)
      if (run === r) add(r.reads, `read ${pathOf(p)}`, Number(result?.bytesRead) || 0)
      return result
    }
    const readFile = handle.readFile
    handle.readFile = async function (this: unknown, ...args: unknown[]) {
      const data = await readFile.apply(this, args)
      if (run === r) add(r.reads, `readFile ${pathOf(p)}`, bytesOf(data))
      return data
    }
    return handle
  })
  wrap(fs, 'createReadStream', (o) => function (this: unknown, p: unknown, ...rest: unknown[]) {
    const stream = o.call(this, p, ...rest)
    // Counted once it closes, from what it read: listening for its data would start it flowing.
    stream.once('close', () => add(r.reads, `stream ${pathOf(p)}`, Number(stream.bytesRead) || 0))
    return stream
  })
  for (const name of ['stat', 'access', 'readdir'] as const) {
    wrap(fs.promises, name, (o) => function (this: unknown, p: unknown, ...rest: unknown[]) {
      add(r.reads, `${name} ${pathOf(p)}`, 0)
      return o.call(this, p, ...rest)
    })
  }
  for (const name of ['statSync', 'readdirSync', 'existsSync'] as const) {
    wrap(fs, name, (o) => function (this: unknown, p: unknown, ...rest: unknown[]) {
      add(r.reads, `${name.replace('Sync', '')} ${pathOf(p)}`, 0)
      return o.call(this, p, ...rest)
    })
  }
  return () => undo.reverse().forEach((u) => u())
}

/** Counts the messages between a window and the main process for a run; returns how to stop. */
function countMessages(r: Run, page: WebContents): () => void {
  const onMessage = (_e: unknown, channel: string, ...args: unknown[]) => add(r.messages, `to main: ${channel}`, sizeOf(args))
  const onSync = (_e: unknown, channel: string, ...args: unknown[]) => add(r.messages, `to main (sync): ${channel}`, sizeOf(args))
  page.on('ipc-message', onMessage)
  page.on('ipc-message-sync', onSync)
  const send = page.send
  page.send = (channel: string, ...args: unknown[]) => {
    add(r.messages, `to window: ${channel}`, sizeOf(args))
    return send.call(page, channel, ...args)
  }
  return () => {
    page.off('ipc-message', onMessage)
    page.off('ipc-message-sync', onSync)
    page.send = send
  }
}

/** The main process's CPU, sampled; resolves to stop, which gives the profile. */
async function profileMain(): Promise<() => Promise<Profile | null>> {
  const session = new inspector.Session()
  session.connect()
  const post = (method: string, params: object = {}) =>
    new Promise<any>((resolve, reject) => session.post(method, params, (err, value) => (err ? reject(err) : resolve(value))))
  await post('Profiler.enable')
  await post('Profiler.setSamplingInterval', { interval: 1000 })
  await post('Profiler.start')
  return async () => {
    try {
      return (await post('Profiler.stop')).profile as Profile
    } catch {
      return null
    } finally {
      session.disconnect()
    }
  }
}

/**
 * A window's CPU, sampled through its debugger; null when it cannot be. A debugger someone else has
 * on it is left alone (nothing is sent through it), and one attached here is always let go.
 */
async function profilePage(page: WebContents): Promise<(() => Promise<Profile | null>) | null> {
  const dbg = page.debugger
  if (dbg.isAttached()) return null
  const letGo = () => {
    try {
      dbg.detach()
    } catch {
      // Gone with its window, or let go already.
    }
  }
  try {
    dbg.attach('1.3')
  } catch {
    return null
  }
  try {
    await dbg.sendCommand('Profiler.enable')
    await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 1000 })
    await dbg.sendCommand('Profiler.start')
  } catch {
    letGo()
    return null
  }
  return async () => {
    try {
      return (await dbg.sendCommand('Profiler.stop')).profile as Profile
    } catch {
      return null
    } finally {
      letGo()
    }
  }
}

/** Time by function (its own, not what it calls), the most first, as lines. */
export function topFunctions(profile: Profile, limit = 40): string[] {
  const own = new Map<number, number>()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + (deltas[i] ?? 0)))
  const byFunction = new Map<string, number>()
  let total = 0
  for (const node of profile.nodes) {
    const us = own.get(node.id) ?? 0
    if (!us) continue
    const f = node.callFrame
    const file = f.url ? f.url.split(/[\\/]/).pop() : ''
    const key = `${f.functionName || '(anonymous)'}${file ? ` ${file}:${f.lineNumber + 1}` : ''}`
    byFunction.set(key, (byFunction.get(key) ?? 0) + us)
    total += us
  }
  return [...byFunction]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, us]) => `${(us / 1e6).toFixed(2).padStart(7)} s ${((us / Math.max(1, total)) * 100).toFixed(1).padStart(5)}%  ${key}`)
}

/** Tallies, the most first by size and then by count, as lines. */
export function topTallies(map: Map<string, Tally>, seconds: number, limit = 50): string[] {
  return [...map]
    .sort((a, b) => b[1].bytes - a[1].bytes || b[1].count - a[1].count)
    .slice(0, limit)
    .map(([key, t]) => `${(t.bytes / 1024 / seconds).toFixed(1).padStart(9)} KB/s ${(t.count / seconds).toFixed(1).padStart(7)} /s  ${key}`)
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

/**
 * Starts measuring for `seconds`, in the background; answers at once with where it will be kept.
 * One run at a time.
 */
export function startProfile(seconds: number, logsFolder: string, pages: () => WebContents[]): { ok: boolean; message: string } {
  if (run) return { ok: false, message: 'oyakata: a profile is being taken already; try again once it is done' }
  const r: Run = { reads: new Map(), messages: new Map(), fds: new Map() }
  run = r
  const folder = join(logsFolder, `profile-${stamp(new Date())}`)
  void (async () => {
    const stops: (() => void)[] = [countReads(r)]
    const shown = pages().filter((p) => !p.isDestroyed())
    for (const p of shown) stops.push(countMessages(r, p))
    const started = Date.now()
    let stopMain: (() => Promise<Profile | null>) | null = null
    const stopPages: { page: number; stop: () => Promise<Profile | null> }[] = []
    try {
      stopMain = await profileMain().catch(() => null)
      for (const [i, p] of shown.entries()) {
        const stop = await profilePage(p)
        if (stop) stopPages.push({ page: i, stop })
      }
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
    } finally {
      const mainProfile = stopMain ? await stopMain() : null
      const pageProfiles = await Promise.all(stopPages.map(async (s) => ({ page: s.page, profile: await s.stop() })))
      stops.forEach((s) => s())
      run = null
      const took = (Date.now() - started) / 1000
      const lines = [
        `Oyakata profile, ${new Date(started).toISOString()}, ${took.toFixed(0)} s`,
        '',
        '== Main process CPU, by function (own time)',
        ...(mainProfile ? topFunctions(mainProfile) : ['(not taken)']),
        '',
        ...pageProfiles.flatMap((p) => [`== Window ${p.page + 1} CPU, by function (own time)`, ...(p.profile ? topFunctions(p.profile) : ['(not taken)']), '']),
        ...(stopPages.length ? [] : ['== Window CPU: not taken (a debugger is on it already)', '']),
        '== Main process file reads (open, read, stat, readdir, exists), by size',
        ...topTallies(r.reads, took),
        '',
        '== Messages between the window and the main process, by size',
        ...topTallies(r.messages, took),
        '',
      ]
      try {
        await mkdir(folder, { recursive: true })
        await writeFile(join(folder, 'summary.txt'), lines.join('\n'))
        if (mainProfile) await writeFile(join(folder, 'main.cpuprofile'), JSON.stringify(mainProfile))
        for (const p of pageProfiles) if (p.profile) await writeFile(join(folder, `window-${p.page + 1}.cpuprofile`), JSON.stringify(p.profile))
      } catch {
        // The logs folder could not be written; nothing else to do.
      }
      pruneProfileFolders(logsFolder)
    }
  })()
  return { ok: true, message: `Measuring for ${seconds} s. The result will be in ${folder} (summary.txt), with CPU profiles to open in a browser's developer tools.` }
}

/** Whether a profile is being taken now. */
export function profiling(): boolean {
  return run !== null
}
