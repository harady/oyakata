// Go to Definition (F12, Ctrl+click) and Find All References (Shift+F12) in the file editor,
// with the editor's own peek and keys, answered by a search of the session's folder (see
// main/codeNavigation.ts). A file it points to opens as a tab at that line.

import type * as Monaco from 'monaco-editor/editor/editor.api'
import { definesSymbolAt, givesName, ownNames, parsePlace, symbolLanguage, type FileLinkPosition, type SymbolLanguage } from '@oyakata/core'
import type { SymbolHitLine, SymbolSearch } from '../../shared/api'

/** What the lookups say, in the app's language (given by the editor, which has its words). */
export type CodeNavigationWords = {
  /** In a file on another computer. */
  far: () => string
  /** More places than are given back. */
  more: (count: number) => string
}

type MonacoApi = typeof Monaco

/** The file each editor model shows (its URI does not keep a Windows path as it was). */
const pathOf = new WeakMap<Monaco.editor.ITextModel, string>()
/** Files shown in the peek, read only for it: by their URI. */
const peekPaths = new Map<string, string>()
/**
 * The files read for the peek, by their path, the latest used last. Kept for the next lookup (a peek
 * or the editor's link may still show one), and let go oldest first once there are more than
 * PEEK_FILES_MAX, unless an editor shows it.
 */
const peekModels = new Map<string, Monaco.editor.ITextModel>()
let peekCount = 0
const PEEK = 'oyakata-peek'
/** Files read at most for one peek. */
const PEEK_FILES_MAX = 30

let openAt: (path: string, position: FileLinkPosition) => void = () => {}
/** Where each jump to another file left from, the latest last (Alt+Left goes back to it). */
const cameFrom: { path: string; position: FileLinkPosition }[] = []
const CAME_FROM_MAX = 50

/** Goes back to where the last jump to another file left from. False when there is none. */
export function goBack(): boolean {
  const place = cameFrom.pop()
  if (!place) return false
  openAt(place.path, place.position)
  return true
}

/** How a file the editor points to is opened (a tab of the pane, at the line). */
export function setOpenFileAt(open: (path: string, position: FileLinkPosition) => void): void {
  openAt = open
}

/** Says which file a model shows, for the search to start from it. */
export function nameModel(model: Monaco.editor.ITextModel, path: string): void {
  pathOf.set(model, path)
}

type Searching = { at: number; found: Promise<SymbolSearch | null>; id: number; waiting: number; done: boolean }
/** The same name asked for again soon (Ctrl held over a word asks as the pointer moves): one search. */
const recent = new Map<string, Searching>()
let searches = 0
/**
 * The search for a name, shared with those asking the same. Once none of them waits (the editor
 * cancels as the pointer moves on), it is stopped, and not kept to be asked again.
 */
function search(path: string, word: string, kind: 'definitions' | 'references', token: Monaco.CancellationToken): Promise<SymbolSearch | null> {
  const key = `${kind}\0${path}\0${word}`
  const now = performance.now()
  for (const [k, v] of recent) if (v.done && now - v.at > 10_000) recent.delete(k)
  let entry = recent.get(key)
  if (!entry) {
    const id = ++searches
    const made: Searching = { at: now, id, waiting: 0, done: false, found: Promise.resolve(null) }
    made.found = window.oyakata.findSymbol(path, word, kind, id).catch(() => null).finally(() => { made.done = true })
    recent.set(key, made)
    entry = made
  }
  const searching = entry
  searching.waiting++
  let left = false
  const leave = () => {
    if (left) return
    left = true
    searching.waiting--
    if (searching.waiting > 0 || searching.done) return
    window.oyakata.stopFindSymbol(searching.id)
    if (recent.get(key) === searching) recent.delete(key)
  }
  const cancelled = token.onCancellationRequested(leave)
  return searching.found.finally(() => {
    cancelled.dispose()
    if (!left) { left = true; searching.waiting-- }
  })
}

const fullPath = (folder: string, relative: string) => {
  const sep = folder.includes('\\') ? '\\' : '/'
  return `${folder.replace(/[\\/]+$/, '')}${sep}${relative.split('/').join(sep)}`
}

/** The hits as places the editor can show, a file other than this one read for the peek. */
async function locations(api: MonacoApi, model: Monaco.editor.ITextModel, from: string, found: SymbolSearch, hits: SymbolHitLine[], word: string, token: Monaco.CancellationToken): Promise<Monaco.languages.Location[]> {
  if (token.isCancellationRequested) return []
  const uris = new Map<string, Monaco.Uri | null>()
  try {
    return await placesOf(api, model, from, found, hits, word, token, uris)
  } finally {
    // Given back, the files read are kept; let go of (cancelled), only those an editor shows.
    letGoOfPeekFiles(token.isCancellationRequested ? new Set() : new Set(uris.keys()))
  }
}

async function placesOf(api: MonacoApi, model: Monaco.editor.ITextModel, from: string, found: SymbolSearch, hits: SymbolHitLine[], word: string, token: Monaco.CancellationToken, uris: Map<string, Monaco.Uri | null>): Promise<Monaco.languages.Location[]> {
  const out: Monaco.languages.Location[] = []
  for (const hit of hits) {
    // No path: a place in this file, read from the editor (see placesHere).
    const path = hit.path ? fullPath(found.folder, hit.path) : from
    let uri = path === from ? model.uri : uris.get(path)
    if (uri === undefined) {
      uri = null
      if (token.isCancellationRequested) return []
      if (uris.size < PEEK_FILES_MAX) {
        const read = await window.oyakata.readTextFile(path).catch(() => null)
        if (token.isCancellationRequested) return []
        if (read && 'text' in read) {
          let kept = peekModels.get(path)
          if (kept?.isDisposed()) kept = undefined
          if (kept) {
            // As it is on the disk now.
            if (kept.getValue() !== read.text) kept.setValue(read.text)
            peekModels.delete(path)
          } else {
            // Its place in the folder, as the peek's list shows it; the number keeps two folders' files apart.
            const made = api.Uri.from({ scheme: PEEK, path: `/${hit.path}`, query: String(++peekCount) })
            kept = api.editor.createModel(read.text, model.getLanguageId(), made)
            peekPaths.set(made.toString(), path)
          }
          peekModels.set(path, kept)
          uri = kept.uri
        }
      }
      uris.set(path, uri)
    }
    if (!uri) continue
    out.push({ uri, range: new api.Range(hit.line, hit.column, hit.line, hit.column + word.length) })
  }
  return out
}

/**
 * The files read for an earlier peek beyond the most kept, oldest first: those no editor shows, and not
 * just given. With nothing given (the lookup cancelled), the files it read too, beyond those shown.
 */
function letGoOfPeekFiles(given: Set<string>): void {
  const most = given.size ? PEEK_FILES_MAX : 0
  for (const [path, kept] of peekModels) {
    if (peekModels.size <= most) return
    if (given.has(path) || (!kept.isDisposed() && kept.isAttachedToEditor())) continue
    peekModels.delete(path)
    peekPaths.delete(kept.uri.toString())
    if (!kept.isDisposed()) kept.dispose()
  }
}

/**
 * A short note at the word, in the editor's own way, `after` ms from now: after the editor's own (it
 * says when nothing was found, once the lookup has answered), or the peek has opened, so this one stays.
 */
function tell(api: MonacoApi, model: Monaco.editor.ITextModel, position: Monaco.Position, text: string, after: number): void {
  setTimeout(() => {
    // The editor the keys were pressed in, not the peek's own (it may show the same file).
    const editors = api.editor.getEditors().filter((e) => e.getModel() === model && !e.getContainerDomNode().closest('.peekview-widget'))
    const editor = editors.find((e) => e.hasWidgetFocus()) ?? editors[0]
    const messages = editor?.getContribution('editor.contrib.messageController') as { showMessage?: (text: string, at: Monaco.IPosition) => void } | null | undefined
    messages?.showMessage?.(text, position)
  }, after)
}

/** A name as a pattern: $ is the one character of a name a pattern reads otherwise. */
const escaped = (word: string) => word.split('$').join('\\$')
/** Lines read at most from one file, as in the search of the folder. */
const PER_FILE = 200

/**
 * The places in the file asked from, read from the editor's text: it may have changes not saved yet,
 * which the search of the folder (it reads the disk) does not see. Columns as the editor counts them.
 */
function placesHere(model: Monaco.editor.ITextModel, word: string, kind: 'definitions' | 'references', language: SymbolLanguage): SymbolHitLine[] {
  const out: SymbolHitLine[] = []
  const name = new RegExp(`(?<![\\w$])${escaped(word)}(?![\\w$])`, 'g')
  const lines = kind === 'definitions' ? model.getLinesContent() : []
  for (let line = 1; line <= model.getLineCount() && out.length < PER_FILE; line++) {
    const text = model.getLineContent(line)
    if (!text.includes(word) || (kind === 'definitions' && !definesSymbolAt(lines, line - 1, word, language))) continue
    // In Python, a definition once, at the name it gives (the first: self.name = name). Not in JavaScript,
    // where a line may use a name before it defines it (function a() { return b() } function b() {}).
    for (const match of text.matchAll(name)) {
      out.push({ path: '', line, column: match.index + 1, text: '' })
      if (kind === 'definitions' && language === 'py') break
    }
  }
  return out
}

let added = false

/** Adds the editor's definition and reference lookups for the languages that can be followed. Once. */
export function addCodeNavigation(api: MonacoApi, words: CodeNavigationWords): void {
  if (added) return
  added = true
  const lookup = async (kind: 'definitions' | 'references', model: Monaco.editor.ITextModel, position: Monaco.Position, token: Monaco.CancellationToken) => {
    const from = pathOf.get(model)
    const word = model.getWordAtPosition(position)?.word
    const language = from ? symbolLanguage(from) : null
    if (!from || !word || !language) return []
    if (parsePlace(from)?.machine) {
      tell(api, model, position, words.far(), 50)
      return []
    }
    const found = await search(from, word, kind, token)
    if (!found || model.isDisposed() || token.isCancellationRequested) return []
    // This file's places from the editor's text, the others' from the search.
    const elsewhere = (kind === 'definitions' ? found.definitions : found.references).filter((hit) => fullPath(found.folder, hit.path) !== from)
    let hits = [...placesHere(model, word, kind, language), ...elsewhere]
    // A parameter or variable of a function the place is in is that name, and no other; one made in
    // another function is not. After a dot (self.name, store.open) it is a member: none of these.
    const start = model.getWordAtPosition(position)?.startColumn ?? 1
    const member = model.getLineContent(position.lineNumber)[start - 2] === '.'
    // A member is never a variable of this file's (a method, def or function, may be one).
    if (kind === 'definitions' && member) {
      hits = hits.filter((hit) => {
        const text = hit.path === '' ? model.getLineContent(hit.line) : ''
        return !text || !givesName(text, word, language) || /\b(?:def|class|function)\b/.test(text)
      })
    }
    if (kind === 'definitions' && !member) {
      const names = ownNames(model.getLinesContent(), { line: position.lineNumber - 1, column: position.column }, word, language)
      hits = names.own.length
        ? names.own.map((place) => ({ path: '', line: place.line + 1, column: place.column, text: '' }))
        : hits.filter((hit) => hit.path !== '' || !names.elsewhere.includes(hit.line - 1))
    }
    try {
      const places = await locations(api, model, from, found, hits, word, token)
      // More than it gives back: the list says it is cut (the peek counts only what it was given).
      if (found.limited && places.length && kind === 'references') tell(api, model, position, words.more(places.length), 400)
      return places
    } catch (error) {
      console.warn(`Could not show where ${word} is ${kind === 'definitions' ? 'defined' : 'used'}:`, error)
      return []
    }
  }
  // Python's stub files are Python to the editor too (its own list has .py and a few others, not .pyi).
  api.languages.register({ id: 'python', extensions: ['.pyi'] })
  for (const language of ['typescript', 'javascript', 'python', 'go', 'rust', 'csharp', 'java']) {
    api.languages.registerDefinitionProvider(language, { provideDefinition: (model, position, token) => lookup('definitions', model, position, token) })
    api.languages.registerReferenceProvider(language, { provideReferences: (model, position, _context, token) => lookup('references', model, position, token) })
  }
  // A place in another file: opened as a tab, at that line.
  api.editor.registerEditorOpener({
    openCodeEditor(source, resource, at) {
      const model = api.editor.getModel(resource)
      const file = peekPaths.get(resource.toString()) ?? (model ? pathOf.get(model) : undefined)
      if (!file) return false
      const from = source.getModel()
      const was = from && pathOf.get(from)
      const position = source.getPosition()
      if (was && position) {
        cameFrom.push({ path: was, position: { line: position.lineNumber, column: position.column } })
        if (cameFrom.length > CAME_FROM_MAX) cameFrom.shift()
      }
      const line = at ? ('startLineNumber' in at ? at.startLineNumber : at.lineNumber) : 1
      const column = at ? ('startColumn' in at ? at.startColumn : at.column) : 1
      openAt(file, { line, column })
      return true
    },
  })
}
