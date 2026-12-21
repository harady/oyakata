// Formats a file with the formatters that come with the editor. Each is the editor's own language
// worker, asked for its formatting alone: none of the language services is registered, so no
// suggestions, markers or hovers come with it. A worker is read only when a file needs it.
import type * as Monaco from 'monaco-editor/editor/editor.api'
import { formatterFor, narrowChanges, type Formatter, type TextChange } from './formatEdits.ts'

interface LspEdit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
  newText: string
}
interface TypeScriptEdit {
  span: { start: number; length: number }
  newText: string
}
interface FormatProxy {
  format(uri: string, range: null, options: object): Promise<LspEdit[]>
  getFormattingEditsForDocument(uri: string, options: object): Promise<TypeScriptEdit[]>
}

type Family = 'json' | 'css' | 'html' | 'typescript'
const familyOf = (formatter: Formatter): Family =>
  formatter === 'scss' || formatter === 'less' ? 'css' : formatter === 'javascript' ? 'typescript' : formatter

const WORKERS: Record<Family, () => Promise<{ default: new () => Worker }>> = {
  json: () => import('monaco-editor/language/json/json.worker?worker'),
  css: () => import('monaco-editor/language/css/css.worker?worker'),
  html: () => import('monaco-editor/language/html/html.worker?worker'),
  typescript: () => import('monaco-editor/language/typescript/ts.worker?worker'),
}

/** What each worker is started with, as the editor's language services start it. */
function startData(formatter: Formatter): object {
  switch (familyOf(formatter)) {
    case 'json': return { languageId: 'json', languageSettings: {}, enableSchemaRequest: false }
    case 'css': return { languageId: formatter, options: {} }
    case 'html': return { languageId: 'html', languageSettings: {} }
    case 'typescript': return { compilerOptions: { allowNonTsExtensions: true, allowJs: true, noLib: true }, extraLibs: {} }
  }
}

const IDLE = 60_000
const workers = new Map<Formatter, { worker: Monaco.editor.MonacoWebWorker<FormatProxy>; timer?: ReturnType<typeof setTimeout> }>()

async function workerFor(api: typeof Monaco, formatter: Formatter) {
  let entry = workers.get(formatter)
  if (!entry) {
    const { default: Start } = await WORKERS[familyOf(formatter)]()
    entry = workers.get(formatter)
    if (!entry) {
      const started = new Start()
      // The first message wakes the worker, the second creates its service.
      started.postMessage('ignore')
      started.postMessage(startData(formatter))
      entry = { worker: api.editor.createWebWorker<FormatProxy>({ worker: started }) }
      workers.set(formatter, entry)
    }
  }
  const kept = entry
  clearTimeout(kept.timer)
  kept.timer = setTimeout(() => {
    workers.delete(formatter)
    kept.worker.dispose()
  }, IDLE)
  return kept.worker
}

/** The changes that format the file, or null when it has no formatter. */
export async function formattingChanges(api: typeof Monaco, model: Monaco.editor.ITextModel, path: string): Promise<TextChange[] | null> {
  const formatter = formatterFor(path)
  if (!formatter) return null
  const worker = await workerFor(api, formatter)
  await worker.withSyncedResources([model.uri])
  const proxy = await worker.getProxy()
  const uri = model.uri.toString()
  // The file's own indentation, as the editor read it.
  const { tabSize, insertSpaces } = model.getOptions()
  const source = model.getValue()
  let changes: TextChange[]
  if (familyOf(formatter) === 'typescript') {
    const edits = await proxy.getFormattingEditsForDocument(uri, {
      tabSize,
      indentSize: tabSize,
      convertTabsToSpaces: insertSpaces,
      indentStyle: 2,
      newLineCharacter: model.getEOL(),
      insertSpaceAfterCommaDelimiter: true,
      insertSpaceAfterSemicolonInForStatements: true,
      insertSpaceBeforeAndAfterBinaryOperators: true,
      insertSpaceAfterKeywordsInControlFlowStatements: true,
      insertSpaceAfterFunctionKeywordForAnonymousFunctions: true,
      insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
    })
    changes = edits.map((e) => ({ start: e.span.start, end: e.span.start + e.span.length, text: e.newText }))
  } else {
    const edits = await proxy.format(uri, null, { tabSize, insertSpaces })
    const offset = (at: LspEdit['range']['start']) => model.getOffsetAt({ lineNumber: at.line + 1, column: at.character + 1 })
    changes = edits.map((e) => ({ start: offset(e.range.start), end: offset(e.range.end), text: e.newText }))
  }
  return narrowChanges(source, changes, model.getEOL())
}
