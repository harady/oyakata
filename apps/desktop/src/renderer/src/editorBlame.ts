import type * as Monaco from 'monaco-editor/editor/editor.api'
import { shiftBlame, type BlamedLine } from '@oyakata/core'
import { currentLanguage } from './i18n'
import { loadItem, saveItem } from './storage'

const preference = 'oyakata.editor.blame'
export const inlineBlame = () => loadItem(preference) === 'on'
export const setInlineBlame = (on: boolean) => saveItem(preference, on ? 'on' : 'off')

/**
 * Says, faintly after the line the cursor is on, who last changed it and in which commit. The file
 * is blamed once, here; the edits made afterwards are followed without asking again.
 */
export function showBlame(api: typeof Monaco, editor: Monaco.editor.IStandaloneCodeEditor, path: string): () => void {
  const model = editor.getModel()
  if (!model) return () => {}
  const note = editor.createDecorationsCollection()
  let lines: (BlamedLine | null)[] = []
  let live = true
  // The lengths before an edit tell a line put in after another from one that splits it.
  let lengths = model.getLinesContent().map((l) => l.length)
  const draw = () => {
    const at = editor.getPosition()?.lineNumber
    const by = at ? lines[at - 1] : null
    if (!at || !by) return note.clear()
    const column = model.getLineMaxColumn(at)
    const date = new Date(by.time * 1000).toLocaleDateString(currentLanguage())
    note.set([{
      range: new api.Range(at, column, at, column),
      options: {
        showIfCollapsed: true,
        after: { content: `    ${by.author}, ${date} • ${by.summary}`, inlineClassName: 'editor-blame', cursorStops: api.editor.InjectedTextCursorStops.None },
      },
    }])
  }
  const edits = model.onDidChangeContent((e) => {
    // Given from the end of the text to its start, so each leaves the earlier ones where they were.
    for (const change of e.changes) {
      const { startLineNumber, startColumn, endLineNumber, endColumn } = change.range
      const atEnd = endColumn === (lengths[endLineNumber - 1] ?? 0) + 1
      shiftBlame(lines, { range: { startLineNumber, startColumn, endLineNumber, endColumn: atEnd ? Number.MAX_SAFE_INTEGER : endColumn }, text: change.text })
    }
    lengths = model.getLinesContent().map((l) => l.length)
    draw()
  })
  const moves = editor.onDidChangeCursorPosition(draw)
  void window.oyakata.fileEditorBlame(path).catch(() => null).then((rows) => {
    if (!live || !rows) return
    // A line that is not as git read it (changed since, or not saved yet) is said to be nobody's.
    lines = model.getLinesContent().map((text, i) => (rows[i]?.text === text ? rows[i]!.by : null))
    draw()
  })
  return () => {
    live = false
    edits.dispose()
    moves.dispose()
    note.clear()
  }
}
