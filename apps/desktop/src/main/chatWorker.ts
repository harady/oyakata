// The chat worker: reads and parses conversation files off the main process's thread (see
// chatWatch.ts, which asks it). A long conversation is read in pieces of a few megabytes, each
// parsed here and handed to the main process to pass on; the next piece is read only once the main
// process has taken the last one, so it never has more than one to pass on for a reader at a time.

import { readFile } from 'node:fs/promises'
import { parentPort } from 'node:worker_threads'
import type { ChatEntry } from '@oyakata/core'
import { chatImageFile, imagesWritten, pruneChatImages, setChatImageFolder, setChatImageMachine } from './chatImages'
import { newReading, readConversation, readingAt, readNew, readCodexInfo, readExportPart, readNewer, readOlder, readPart, readToolDetail, claudeWrote, setCarriedRecords, type ChatVendor, type FromEnd, type Reading } from './chatRead'
import type { ChatSearchArea } from './chatSearch'
import type { ExportPart } from './chatExport'
import { outlineConversation } from './chatOutline'
import { codexOver } from './codexHandOver'
import { readGlimpses, type TurnLines } from './chatGlimpse'
import { homesOfConversation, setAccountHomes, type AccountHomes } from './vendorHome'

export type ChatWorkerRequest =
  /** `machine`: this worker runs on another machine, which the app knows by this name (see farChat.ts). */
  | { kind: 'images'; folder: string; machine?: string }
  /** The accounts' folders, where conversations are looked for too. */
  | { kind: 'homes'; homes: AccountHomes }
  /** The files conversations were carried to this machine in, by ID (see Session.carried in core). */
  | { kind: 'carried'; records: Record<string, string> }
  /** Whether Claude Code here has a record of its own of a conversation. */
  | { kind: 'wrote'; id: number; vendorSessionId: string }
  /** What of a Codex conversation could be handed over (see codexHandOver.ts). */
  | { kind: 'codex-over'; id: number; vendorSessionId: string; items: boolean }
  | { kind: 'watch'; key: string; gen: number; vendor: ChatVendor; vendorSessionId: string; from: number; folder?: string; fromEnd?: FromEnd }
  | { kind: 'unwatch'; key: string }
  | { kind: 'folder'; key: string; folder: string }
  /** The main process has passed on the last piece sent for a reader. */
  | { kind: 'taken'; key: string; gen: number }
  | { kind: 'detail'; id: number; vendor: ChatVendor; vendorSessionId: string; toolIds: string[] }
  | { kind: 'read'; id: number; vendor: ChatVendor; vendorSessionId: string }
  | { kind: 'older'; id: number; vendor: ChatVendor; vendorSessionId: string; before: number; light?: boolean }
  | { kind: 'part'; id: number; vendor: ChatVendor; vendorSessionId: string; at: number }
  | { kind: 'newer'; id: number; vendor: ChatVendor; vendorSessionId: string; after: number }
  | { kind: 'export'; id: number; vendor: ChatVendor; vendorSessionId: string; from: number; pending: ExportPart['pending'] }
  /** `key`: whose search it is; a newer one with the same key replaces it. */
  | { kind: 'find'; id: number; key: string; vendor: ChatVendor; vendorSessionId: string; query: string; ranges: ChatSearchArea }
  | { kind: 'outline'; id: number; vendor: ChatVendor; vendorSessionId: string }
  | { kind: 'glimpse'; id: number; vendor: ChatVendor; vendorSessionId: string; turns: TurnLines[] }
  /** On another machine: what the record there says of a Codex conversation's latest turn (see readCodexInfo). */
  | { kind: 'info'; id: number; vendorSessionId: string }
  /** On another machine: an image there, by its address there, as base64. */
  | { kind: 'image'; id: number; address: string }

export type ChatWorkerMessage =
  /** `before`: the reading started there, from the end of the file (see readNew). */
  | { kind: 'entries'; key: string; gen: number; entries: ChatEntry[]; reset: boolean; at: number; caughtUp: boolean; before?: number }
  | { kind: 'reply'; id: number; result: unknown }

const POLL_MS = 600

interface Follow {
  gen: number
  /** Where its conversation was looked for first when it started. */
  home: string | undefined
  reading: Reading
  /** Where the first read starts: from the start, its piece is marked as a fresh start. */
  from: number
  timer: ReturnType<typeof setInterval>
  /** Not read yet: its first piece is sent even with nothing in it. */
  first: boolean
  /** A piece sent and not taken yet; reading again waits for it. */
  sent: boolean
  /** The last read stopped before the end: the next piece is read as soon as the last is taken. */
  more: boolean
  /** The last piece sent was not the end: the reader has not been told it has all of it. */
  behind: boolean
  /** Reading now (a read waits for its images to be written). */
  busy: boolean
}

const follows = new Map<string, Follow>()
/** Each searcher's latest search (see the 'find' request): an older one stops. */
const finding = new Map<string, number>()

function post(message: ChatWorkerMessage): void {
  parentPort!.postMessage(message)
}

/** Reads the next piece for a reader and sends it, unless one sent is not taken yet. */
async function step(key: string, f: Follow): Promise<void> {
  if (f.sent || f.busy || follows.get(key) !== f) return
  f.busy = true
  try {
    let read: ReturnType<typeof readNew>
    try {
      read = readNew(f.reading)
    } catch {
      // A file being written can fail to read for a moment; the next poll tries again.
      return
    }
    const { entries, reset, more, before } = read
    f.more = !!more
    if (!f.first && !entries.length && !reset) {
      // A piece with no whole line in it (one long line, an image's): the reading goes straight on;
      // at the end, the reader is told it has the end, which it waits for to show the chat.
      if (more) setImmediate(() => void step(key, f))
      if (more || !f.behind) return
    }
    // The images in it are in their files before the page is given their addresses.
    if (entries.length) await imagesWritten()
    if (follows.get(key) !== f) return
    const fresh = f.first && (f.reading.offset === 0 || reset || f.from === 0)
    f.first = false
    f.sent = true
    f.behind = !!more
    post({ kind: 'entries', key, gen: f.gen, entries, reset: fresh || reset, at: readingAt(f.reading), caughtUp: !more, ...(before !== undefined ? { before } : {}) })
  } finally {
    f.busy = false
  }
}

function unwatch(key: string): void {
  const f = follows.get(key)
  if (!f) return
  clearInterval(f.timer)
  follows.delete(key)
}

async function answer(id: number, work: () => unknown): Promise<void> {
  let result: unknown = null
  try {
    result = await work()
  } catch {
    // Answered with nothing: the main process gives its caller what it gives when nothing is found.
  }
  try {
    await imagesWritten()
  } catch {
    // As above.
  }
  post({ kind: 'reply', id, result })
}

type WatchRequest = Extract<ChatWorkerRequest, { kind: 'watch' }>

function watch(m: WatchRequest): void {
  unwatch(m.key)
  const f: Follow = {
    gen: m.gen,
    home: homesOfConversation(m.vendor, m.vendorSessionId)[0],
    reading: newReading(m.vendor, m.vendorSessionId, m.from, m.folder, m.fromEnd),
    from: m.from,
    timer: setInterval(() => void step(m.key, f), POLL_MS),
    first: true,
    sent: false,
    more: false,
    behind: false,
    busy: false,
  }
  follows.set(m.key, f)
  void step(m.key, f)
}

/** The account of a conversation being read was not known when its reading started: it is read anew from its own folder. */
function watchMoved(): void {
  for (const [key, f] of [...follows]) {
    const { vendor, vendorSessionId, folder, fromEnd } = f.reading
    if (f.home !== homesOfConversation(vendor, vendorSessionId)[0]) watch({ kind: 'watch', key, gen: f.gen, vendor, vendorSessionId, from: 0, folder, fromEnd })
  }
}

parentPort?.on('message', (m: ChatWorkerRequest) => {
  switch (m.kind) {
    case 'images':
      setChatImageFolder(m.folder)
      // There, the app itself looks after no folder.
      if (m.machine) {
        setChatImageMachine(m.machine)
        pruneChatImages()
      }
      return
    case 'homes':
      setAccountHomes(m.homes)
      watchMoved()
      return
    case 'carried':
      setCarriedRecords(m.records)
      return
    case 'wrote':
      void answer(m.id, () => claudeWrote(m.vendorSessionId))
      return
    case 'codex-over':
      void answer(m.id, () => codexOver(m.vendorSessionId, m.items === true))
      return
    case 'watch':
      watch(m)
      return
    case 'unwatch':
      unwatch(m.key)
      return
    case 'folder': {
      const f = follows.get(m.key)
      if (f) f.reading.folder = m.folder
      return
    }
    case 'taken': {
      const f = follows.get(m.key)
      if (!f || f.gen !== m.gen) return
      f.sent = false
      // A long file goes on being read at once, a piece at a time: the chat knows where it was
      // read only once it has the end.
      if (f.more) void step(m.key, f)
      return
    }
    case 'info':
      void answer(m.id, () => readCodexInfo(m.vendorSessionId))
      return
    case 'detail':
      void answer(m.id, () => readToolDetail(m.vendor, m.vendorSessionId, m.toolIds))
      return
    case 'read':
      void answer(m.id, () => readConversation(m.vendor, m.vendorSessionId))
      return
    case 'older':
      void answer(m.id, () => readOlder(m.vendor, m.vendorSessionId, m.before, m.light))
      return
    case 'part':
      void answer(m.id, () => readPart(m.vendor, m.vendorSessionId, m.at))
      return
    case 'export':
      void answer(m.id, () => readExportPart(m.vendor, m.vendorSessionId, m.from, m.pending))
      return
    case 'newer':
      void answer(m.id, () => readNewer(m.vendor, m.vendorSessionId, m.after))
      return
    case 'find': {
      finding.set(m.key, m.id)
      const wanted = () => finding.get(m.key) === m.id
      void answer(m.id, async () => {
        try {
          // Loaded when first looked for: it brings the Markdown parser (to find what a chat shows of a
          // reply), half a megabyte a worker that only reads conversations does not need.
          const { findInConversation } = await import('./chatSearch')
          return await findInConversation(m.vendor, m.vendorSessionId, m.query, m.ranges, wanted)
        } finally {
          if (wanted()) finding.delete(m.key)
        }
      })
      return
    }
    case 'outline':
      void answer(m.id, () => outlineConversation(m.vendor, m.vendorSessionId))
      return
    case 'glimpse':
      void answer(m.id, () => readGlimpses(m.vendor, m.vendorSessionId, m.turns))
      return
    case 'image':
      void answer(m.id, async () => {
        await imagesWritten()
        const file = chatImageFile(m.address)
        return file ? (await readFile(file)).toString('base64') : null
      })
      return
  }
})
