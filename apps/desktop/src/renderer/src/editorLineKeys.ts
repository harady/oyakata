import { isMac } from '@oyakata/core'
import type * as Monaco from 'monaco-editor/editor/editor.api'

/** A selection as the editor gives it: lines and columns count from 1. */
export interface Span {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
}

/**
 * What deleting to the start (or the end) of the line takes away: for each cursor what is between it and
 * there, or the line break when it is there already; a selection goes too. Spans that meet become one.
 * `lineEnd` is the column after a line's last character, and `lastLine` the number of the last line.
 */
export function spansToLineEdge(to: 'start' | 'end', selections: readonly Span[], lineEnd: (line: number) => number, lastLine: number): Span[] {
  const spans = selections.map(({ startLineNumber, startColumn, endLineNumber, endColumn }): Span => {
    const empty = startLineNumber === endLineNumber && startColumn === endColumn
    if (to === 'start') {
      if (empty && startColumn === 1 && startLineNumber > 1) return { startLineNumber: startLineNumber - 1, startColumn: lineEnd(startLineNumber - 1), endLineNumber, endColumn }
      return { startLineNumber, startColumn: 1, endLineNumber, endColumn }
    }
    if (empty && endColumn === lineEnd(endLineNumber) && endLineNumber < lastLine) return { startLineNumber, startColumn, endLineNumber: endLineNumber + 1, endColumn: 1 }
    return { startLineNumber, startColumn, endLineNumber, endColumn: lineEnd(endLineNumber) }
  })
  spans.sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn)
  const joined: Span[] = []
  for (const span of spans) {
    const last = joined.at(-1)
    if (!last || span.startLineNumber > last.endLineNumber || (span.startLineNumber === last.endLineNumber && span.startColumn > last.endColumn)) joined.push(span)
    else if (span.endLineNumber > last.endLineNumber || (span.endLineNumber === last.endLineNumber && span.endColumn > last.endColumn)) {
      last.endLineNumber = span.endLineNumber
      last.endColumn = span.endColumn
    }
  }
  return joined
}

/**
 * Cmd+Backspace and Cmd+Delete on a Mac, as in any text there. The editor has them in a part that also
 * takes Cmd+K, Cmd+Enter and others, which are the app's own, so that part is not loaded.
 */
export function addLineKeys(api: typeof Monaco, editor: Monaco.editor.IStandaloneCodeEditor): () => void {
  if (!isMac()) return () => {}
  const actions = ([['start', api.KeyCode.Backspace], ['end', api.KeyCode.Delete]] as const).map(([to, key]) =>
    editor.addAction({
      id: `delete-to-line-${to}`,
      label: `Delete to the ${to} of the line`,
      precondition: '!editorReadonly',
      keybindingContext: 'editorTextFocus',
      keybindings: [api.KeyMod.CtrlCmd | key],
      run: () => {
        const model = editor.getModel()
        const selections = editor.getSelections()
        if (!model || !selections) return
        const spans = spansToLineEdge(to, selections, (line) => model.getLineMaxColumn(line), model.getLineCount())
        editor.pushUndoStop()
        editor.executeEdits('delete-to-line-edge', spans.map((range) => ({ range, text: '' })))
        editor.pushUndoStop()
        const at = editor.getPosition()
        if (at) editor.revealPosition(at)
      },
    }),
  )
  return () => actions.forEach((action) => action.dispose())
}
