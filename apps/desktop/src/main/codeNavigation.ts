// A name's definitions and uses in a session's folder, for the editor's Go to Definition and Find
// All References (see packages/core/src/codeNavigation.ts). Only when asked, with git grep in the
// background (it reads a large repository in well under a second, and leaves out what git
// ignores), bounded in time and in what it gives back.

import { relative, sep } from 'node:path'
import { definesSymbol, isSymbolWord, parseGrepLines, rankHits, symbolFileEnds, symbolLanguage, type SymbolHit } from '@oyakata/core'
import type { SymbolSearch } from '../shared/api'
import { sessionFolderHolding } from './changes'
import { git } from './gitRun'
import { fileInSession } from './readFiles'

const TIME_MS = 5000
/** Lines read at most from one file (a long file of uses is cut, its definitions are near its top). */
const PER_FILE = 200
/** Hits given back at most. */
const HITS_MAX = 500
/** What git writes that is read at most, from its start (the lines past it are not waited for). */
const OUT_MAX = 8 * 1024 * 1024

type Running = { stopped: boolean; stop?: () => void }
/** The searches that may be stopped, from when they are asked for: by the window's number and the caller's. */
const running = new Map<string, Running>()

/** Stops a search the editor no longer waits for (the key let go, another word asked), started or not yet. */
export function stopFindSymbol(id: string): void {
  const search = running.get(id)
  if (!search) return
  search.stopped = true
  search.stop?.()
}

/** Where `word` is defined (`definitions`) and used (`references`, the definitions among them), from the file `path`. */
export async function findSymbol(path: unknown, word: unknown, kind: unknown, id?: string): Promise<SymbolSearch | null> {
  // Stoppable from the first: a stop that comes before git has started is kept for it.
  const search: Running = { stopped: false }
  if (id) running.set(id, search)
  try {
    return await find(path, word, kind, search)
  } finally {
    if (id && running.get(id) === search) running.delete(id)
  }
}

async function find(path: unknown, word: unknown, kind: unknown, search: Running): Promise<SymbolSearch | null> {
  if (typeof word !== 'string' || !isSymbolWord(word) || (kind !== 'definitions' && kind !== 'references')) return null
  const language = typeof path === 'string' ? symbolLanguage(path) : null
  const folder = typeof path === 'string' ? sessionFolderHolding(path) : null
  if (!language || !folder || !(await fileInSession(path)) || search.stopped) return null
  const started = performance.now()
  const from = relative(folder, path as string).split(sep).join('/')
  // What it writes, from its start: a stoppable git keeps only the end of it.
  let written = ''
  let full = false
  const found = await git(folder, [
    '-c', 'core.quotePath=false', 'grep', '--untracked', '-I', '-n', '--column', '-z', '--no-color',
    '-w', '-F', `--max-count=${PER_FILE}`, '-e', word, '--', ...symbolFileEnds(language).map((end) => `*${end}`),
  ], TIME_MS, undefined, {
    optional: true,
    started: (stop) => {
      search.stop = stop
      if (search.stopped) stop()
    },
    stdout: (text) => {
      if (full) return
      written += text
      if (written.length < OUT_MAX) return
      full = true
      search.stop?.()
    },
  })
  if (search.stopped) return null
  // 1: nothing found. Out of time or too much: what it found so far, said to be cut. Anything else: not a repository.
  if (!found.ok && found.code !== 1 && !found.stopped) return null
  const hits = parseGrepLines(written)
  const perFile = new Map<string, number>()
  for (const hit of hits) perFile.set(hit.path, (perFile.get(hit.path) ?? 0) + 1)
  const definitions = rankHits(hits.filter((h) => definesSymbol(h.text, word, language)), from)
  const references = kind === 'references' ? rankHits(hits, from) : []
  const limited = definitions.length > HITS_MAX || references.length > HITS_MAX || !!found.stopped || [...perFile.values()].some((n) => n >= PER_FILE)
  const out = (list: SymbolHit[]) => list.slice(0, HITS_MAX).map((h) => ({ ...h, text: h.text.slice(0, 300) }))
  return { folder, definitions: out(definitions), references: out(references), limited, ms: Math.round(performance.now() - started) }
}
