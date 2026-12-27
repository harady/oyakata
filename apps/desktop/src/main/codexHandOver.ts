// Gives a Codex conversation to the Codex of another machine: a conversation is begun there, by its
// own app-server, and given what was said and done in this one (see codexHandOver.ts in core). No
// file of Codex's is written or sent, and no turn is run: nothing goes to a model.

import { setImmediate as breathe } from 'node:timers/promises'
import { codexHandOver, codexInitializeLines, codexRequestLine, codexServerDeclineLine, isValidVendorSessionId, JsonLineSplitter, type CodexHandOver, type CodexItem } from '@oyakata/core'
import type { StartPiped } from '../shared/pipedProgram'
import { conversationFile, openConversation } from './chatRead'

/** As much of a record is read at once: the app goes on with other things in between. */
const READ = 4 * 1024 * 1024
/** As much is given at once, in characters; one larger entry goes alone. */
const GIVE = 4 * 1024 * 1024
const ANSWER_MS = 60_000
/** Its input closed, it ends by itself; one that does not is ended. */
const END_MS = 5000

/** What of a conversation of this machine goes along; null when there is no record of it. */
export async function readCodexHandOver(conversation: string): Promise<CodexHandOver | null> {
  const path = conversationFile('codex', conversation)
  if (!path) return null
  const file = openConversation('codex', path)
  try {
    const picked = codexHandOver()
    const { size } = file
    let rest: Buffer[] = []
    for (let at = 0; at < size; ) {
      const data = file.read(at, Math.min(READ, size - at))
      if (!data.length) break
      at += data.length
      let from = 0
      for (let end = data.indexOf(0x0a); end !== -1; end = data.indexOf(0x0a, from)) {
        picked.line(Buffer.concat([...rest, data.subarray(from, end)]).toString('utf8'))
        rest = []
        from = end + 1
      }
      rest.push(data.subarray(from))
      await breathe()
    }
    picked.line(Buffer.concat(rest).toString('utf8'))
    return picked.end()
  } finally {
    file.close()
  }
}

/** How long what goes along is. */
export const handOverBytes = ({ items }: CodexHandOver): number => items.reduce((sum, item) => sum + Buffer.byteLength(JSON.stringify(item)) + 1, 0)

/** One entry a line, as a file that comes from another machine. */
export const handOverLines = ({ items }: CodexHandOver): string => items.map((item) => `${JSON.stringify(item)}\n`).join('')
/** Read back as a record is: whatever another machine wrote in it, only what a conversation is given comes of it. */
export async function linesHandedOver(text: string): Promise<CodexItem[]> {
  const picked = codexHandOver()
  let read = 0
  for (const line of text.split('\n')) {
    try {
      if (line) picked.item(JSON.parse(line))
    } catch {
      // Not an entry.
    }
    if ((read += line.length) < READ) continue
    read = 0
    await breathe()
  }
  return picked.end().items
}
/** What of a conversation goes along, for one that asks from another process: how much, and the entries too when asked for. */
export interface CodexOver extends Pick<CodexHandOver, 'compacted' | 'cut'> {
  count: number
  bytes: number
  items?: CodexItem[]
}
export async function codexOver(conversation: string, withItems: boolean): Promise<CodexOver | null> {
  const over = await readCodexHandOver(conversation)
  return over && { count: over.items.length, bytes: handOverBytes(over), compacted: over.compacted, cut: over.cut, ...(withItems ? { items: over.items } : {}) }
}

/** What the app-server said to a request it did not take. */
class Refused extends Error {}

type Ask = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>

/** Runs the app-server that `start` starts for as long as `use` asks it things. */
async function withAppServer<T>(start: StartPiped, version: string, use: (ask: Ask) => Promise<T>): Promise<T> {
  const waiting = new Map<number, { done: (result: Record<string, unknown>) => void; failed: (why: Error) => void }>()
  const lines = new JsonLineSplitter()
  let nextId = 1
  let over = false
  let gone!: () => void
  const ended = new Promise<void>((resolve) => (gone = resolve))
  const program = start(['app-server'], {
    ended: () => {
      over = true
      for (const { failed } of waiting.values()) failed(new Error('Codex ended before it answered.'))
      waiting.clear()
      gone()
    },
    output: (data) => {
      for (const line of lines.push(data)) {
        let said: { id?: unknown; method?: unknown; result?: unknown; error?: { message?: unknown } }
        try {
          said = JSON.parse(line)
        } catch {
          continue
        }
        if (typeof said?.method === 'string') {
          if (typeof said.id === 'number' || typeof said.id === 'string') program.write(`${codexServerDeclineLine(said.id, said.method)}\n`)
          continue
        }
        const asked = waiting.get(said?.id as number)
        if (!asked) continue
        waiting.delete(said.id as number)
        if (said.error) asked.failed(new Refused(String(said.error.message ?? 'Codex refused.')))
        else asked.done((said.result ?? {}) as Record<string, unknown>)
      }
    },
  })
  const send = (id: number, line: string): Promise<Record<string, unknown>> => {
    if (over) return Promise.reject(new Error('Codex ended before it answered.'))
    let late: NodeJS.Timeout | undefined
    return new Promise<Record<string, unknown>>((done, failed) => {
      waiting.set(id, { done, failed })
      late = setTimeout(() => {
        waiting.delete(id)
        failed(new Error('Codex did not answer in time.'))
      }, ANSWER_MS)
      program.write(`${line}\n`)
    }).finally(() => clearTimeout(late))
  }
  try {
    const [hello, ready] = codexInitializeLines(nextId, version, true)
    await send(nextId++, hello!)
    program.write(`${ready!}\n`)
    return await use((method, params) => {
      const id = nextId++
      return send(id, codexRequestLine(id, method, params))
    })
  } finally {
    program.end()
    let late: NodeJS.Timeout | undefined
    await Promise.race([ended, new Promise((done) => (late = setTimeout(done, END_MS)))])
    clearTimeout(late)
    if (!over) program.stop()
  }
}

/** No conversation has this ID. */
const NONE = '00000000-0000-7000-8000-000000000000'

/** Whether that Codex takes what a conversation held: an old one does not know the request. Throws when it does not run. */
export function takesHandOver(start: StartPiped, version: string): Promise<boolean> {
  return withAppServer(start, version, async (ask) => {
    try {
      await ask('thread/inject_items', { threadId: NONE, items: [] })
    } catch (err) {
      if (!(err instanceof Refused)) throw err
      return !/unknown (variant|method)|method not found/i.test(err.message)
    }
    return true
  })
}

/**
 * Begins a conversation in `cwd` with the chat's own `model` (unset: that Codex's default), gives it `items`, and has `settle` see that they are there and keep
 * the session as being in it. Unless that says so, it is deleted again. Its ID, or null when it was not kept.
 */
export function handOverToCodex(start: StartPiped, { cwd, model, items, version }: { cwd: string; model?: string; items: readonly CodexItem[]; version: string }, settle: (thread: string) => Promise<boolean>): Promise<string | null> {
  return withAppServer(start, version, async (ask) => {
    const begun = (await ask('thread/start', { cwd, ...(model ? { model } : {}) })).thread as { id?: unknown } | undefined
    const thread = begun?.id
    if (!isValidVendorSessionId(thread)) throw new Error('Codex did not begin a conversation.')
    let kept = false
    try {
      for (let from = 0; from < items.length; ) {
        let to = from
        for (let size = 0; to < items.length && (to === from || size < GIVE); to++) size += JSON.stringify(items[to]).length
        await ask('thread/inject_items', { threadId: thread, items: items.slice(from, to) })
        from = to
      }
      kept = await settle(thread)
      return kept ? thread : null
    } finally {
      if (!kept) await ask('thread/delete', { threadId: thread }).catch(() => {})
    }
  })
}
