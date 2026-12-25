// Go to Definition (F12, Ctrl+click) and Find All References (Shift+F12) in the file editor,
// with the editor's own peek and keys, answered by a search of the session's folder (see
// main/codeNavigation.ts). A file it points to opens as a tab at that line.

import type * as Monaco from 'monaco-editor/editor/editor.api'
import { parsePlace, symbolLanguage, type FileLinkPosition } from '@oyakata/core'
import type { SymbolHitLine, SymbolSearch } from '../../shared/api'
import { t } from './i18n'

type MonacoApi = typeof Monaco

/** The file each editor model shows (its URI does not keep a Windows path as it was). */
const pathOf = new WeakMap<Monaco.editor.ITextModel, string>()
/** Files shown in the peek, read only for it: by their URI. */
const peekPaths = new Map<string, string>()
let peekModels: Monaco.editor.ITextModel[] = []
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

/** The same name asked for again soon (Ctrl held over a word asks as the pointer moves): one search. */
const recent = new Map<string, { at: number; found: Promise<SymbolSearch | null> }>()
function search(path: string, word: string, kind: 'definitions' | 'references'): Promise<SymbolSearch | null> {
  const key = `${kind}\0${path}\0${word}`
  const now = performance.now()
  for (const [k, v] of recent) if (now - v.at > 10_000) recent.delete(k)
  const was = recent.get(key)
  if (was) return was.found
  const found = window.oyakata.findSymbol(path, word, kind).catch(() => null)
  recent.set(key, { at: now, found })
  return found
}

const fullPath = (folder: string, relative: string) => {
  const sep = folder.includes('\\') ? '\\' : '/'
  return `${folder.replace(/[\\/]+$/, '')}${sep}${relative.split('/').join(sep)}`
}

/** The hits as places the editor can show, a file other than this one read for the peek. */
async function locations(api: MonacoApi, model: Monaco.editor.ITextModel, from: string, found: SymbolSearch, hits: SymbolHitLine[], word: string): Promise<Monaco.languages.Location[]> {
  for (const old of peekModels) if (!old.isDisposed()) old.dispose()
  peekModels = []
  peekPaths.clear()
  const uris = new Map<string, Monaco.Uri | null>()
  const out: Monaco.languages.Location[] = []
  for (const hit of hits) {
    const path = fullPath(found.folder, hit.path)
    let uri = path === from ? model.uri : uris.get(path)
    if (uri === undefined) {
      uri = null
      if (uris.size < PEEK_FILES_MAX) {
        const read = await window.oyakata.readTextFile(path).catch(() => null)
        if (read && 'text' in read) {
          uri = api.Uri.from({ scheme: PEEK, path: `/${hit.path}` })
          const made = api.editor.createModel(read.text, model.getLanguageId(), uri)
          peekModels.push(made)
          peekPaths.set(uri.toString(), path)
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

let added = false

/** Adds the editor's definition and reference lookups for the languages that can be followed. Once. */
export function addCodeNavigation(api: MonacoApi): void {
  if (added) return
  added = true
  const lookup = (kind: 'definitions' | 'references') => async (model: Monaco.editor.ITextModel, position: Monaco.Position) => {
    const from = pathOf.get(model)
    const word = model.getWordAtPosition(position)?.word
    if (!from || !word || !symbolLanguage(from)) return []
    if (parsePlace(from)?.machine) {
      tell(api, model, position, t('Go to Definition and Find All References are not available yet for files on another computer.'), 50)
      return []
    }
    const found = await search(from, word, kind)
    if (!found || model.isDisposed()) return []
    try {
      const places = await locations(api, model, from, found, kind === 'definitions' ? found.definitions : found.references, word)
      // More than it gives back: the list says it is cut (the peek counts only what it was given).
      if (found.limited && places.length && kind === 'references') tell(api, model, position, t('Only the first {count} places are shown: there are more.', { count: places.length }), 400)
      return places
    } catch (error) {
      console.warn(`Could not show where ${word} is ${kind === 'definitions' ? 'defined' : 'used'}:`, error)
      return []
    }
  }
  for (const language of ['typescript', 'javascript']) {
    api.languages.registerDefinitionProvider(language, { provideDefinition: lookup('definitions') })
    api.languages.registerReferenceProvider(language, { provideReferences: lookup('references') })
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
