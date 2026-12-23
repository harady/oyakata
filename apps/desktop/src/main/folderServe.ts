// The folder worker's part that answers (see folderWorker.ts), apart from how it is spoken to.

import type { FarAllowed, FarFolderMessage, FarFolderRequest, FarResult } from '../shared/farFolderJobs'
import { noteRepositoriesInside, setSessionFolders } from './changes'
import { noteTrustSettings } from './folderTrust'

/**
 * The calls that may be made, by name; anything else is refused. `tell` is for one that goes on
 * after its answer: it says that the folder it was given first has changed.
 */
export type FarCalls = Record<string, (tell: () => void, ...args: unknown[]) => unknown>

/** An answer is sent in pieces of this many characters. */
const PART_CHARS = 64 * 1024
/** Pieces sent and not taken yet, at most: what comes after a long answer has started waits for no more than these. */
const UNDER_WAY_MAX = 4
const ALIVE_MS = 5_000

/** What is looked at from here on is these folders only, whatever a request names (see folderOk in changes.ts). */
function allow({ folders, trusted, inside }: FarAllowed): void {
  noteTrustSettings({ commands: {}, trustedFolders: trusted })
  setSessionFolders(folders)
  for (const folder of folders) noteRepositoriesInside(folder, inside[folder] ?? [])
}

/** Gives what takes the app's requests, one at a time; the answers go through `say`, and `end` is called once the app is gone and nothing is being done. */
export function serveFolders(calls: FarCalls, say: (message: FarFolderMessage) => void, end: () => void = () => {}): (request: FarFolderRequest) => void {
  const answers: { n: number; text: string; at: number }[] = []
  let working = 0
  let underWay = 0
  let ended = false
  let beat: ReturnType<typeof setInterval> | undefined

  const send = (): void => {
    while (underWay < UNDER_WAY_MAX) {
      const next = answers.shift()
      if (!next) return
      const part = next.text.slice(next.at, next.at + PART_CHARS)
      next.at += PART_CHARS
      const last = next.at >= next.text.length
      // In turns: a short answer goes between the pieces of a long one.
      if (!last) answers.push(next)
      underWay++
      say({ n: next.n, part, ...(last ? { last: true as const } : {}) })
    }
  }
  const answer = async (call: string, args: unknown[]): Promise<FarResult> => {
    if (!Object.hasOwn(calls, call)) return { ok: false, message: `Not something that can be asked of a folder: ${call}` }
    try {
      // One left out comes as null, which JSON has in its place.
      return { ok: true, value: await calls[call]!(() => say({ changed: String(args[0]) }), ...args.map((arg) => arg ?? undefined)) }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  }
  return (request) => {
    if ('allow' in request) return allow(request.allow)
    if ('ended' in request) {
      ended = true
      if (!working) end()
      return
    }
    if ('taken' in request) {
      underWay--
      return send()
    }
    if (!working++) beat = setInterval(() => say({ alive: true }), ALIVE_MS)
    void answer(request.call, request.args).then((result) => {
      if (!--working) clearInterval(beat)
      if (ended && !working) return end()
      answers.push({ n: request.n, text: JSON.stringify(result), at: 0 })
      send()
    })
  }
}
