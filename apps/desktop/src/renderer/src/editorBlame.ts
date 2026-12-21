import type * as Monaco from 'monaco-editor/editor/editor.api'
import { shiftLines, trackLines, type BlameRow } from '@oyakata/core'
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
  // A file too large to be blamed is not read through here either.
  if (model.getValueLength() > 1024 * 1024) return () => {}
  const note = editor.createDecorationsCollection()
  // The lines as they were when Git was asked, followed from then on: its answer is about these,
  // however much has been written while it was on its way.
  const asked = model.getLinesContent()
  let lines = trackLines(asked)
  let rows: BlameRow[] | null = null
  let live = true
  const draw = () => {
    const at = editor.getPosition()?.lineNumber
    const from = at ? lines[at - 1]?.from : null
    // A line that is not as Git read it (not saved when it was asked) is said to be nobody's.
    const row = from === null || from === undefined ? undefined : rows?.[from]
    const by = row && row.text === asked[from!] ? row.by : null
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
    for (const change of e.changes) lines = shiftLines(lines, change)
    draw()
  })
  const moves = editor.onDidChangeCursorPosition(draw)
  const stop = () => {
    live = false
    edits.dispose()
    moves.dispose()
    note.clear()
  }
  void window.oyakata.fileEditorBlame(path).catch(() => null).then((answer) => {
    if (!live) return
    if (!answer) return stop()
    rows = answer
    draw()
  })
  return stop
}
