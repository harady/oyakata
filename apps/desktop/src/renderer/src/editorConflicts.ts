import type * as Monaco from 'monaco-editor/editor/editor.api'
import { chosenLines, readConflicts, type ConflictChoice, type ConflictPlace } from '@oyakata/core'
import type { FileConflict } from '../../shared/api'
import { t } from './i18n'

/** What is left to resolve in the file of an editor. */
export interface ConflictsLeft {
  file: FileConflict
  count: number
  /** Markers that are not whole, which only the person can put right. */
  broken: boolean
}

export interface EditorConflicts {
  /** Goes to the place after the cursor, or before it, and around at the ends. */
  go: (way: 1 | -1) => void
  /** Asks Git again whether the file still clashes. */
  ask: () => void
  stop: () => void
}

const CHOICES: [ConflictChoice, string][] = [['current', 'Use current'], ['incoming', 'Use incoming'], ['both', 'Use both']]
const ROW_HEIGHT = 22

/**
 * Colors the two sides of each clash in a file that Git calls unmerged, names them, and offers to
 * keep one or both. Other files are left alone, whatever they hold (a guide about the markers).
 * What is chosen is an edit like any other: it is undone, saved and held back as they are.
 */
export function showConflicts(api: typeof Monaco, editor: Monaco.editor.IStandaloneCodeEditor, path: string, tell: (left: ConflictsLeft | null) => void): EditorConflicts {
  const model = editor.getModel()!
  const colors = editor.createDecorationsCollection()
  let file: FileConflict | null = null
  let places: ConflictPlace[] = []
  let drawn = ''
  let live = true
  let widgets: Monaco.editor.IContentWidget[] = []
  let zones: string[] = []

  const names = (place: ConflictPlace) => ({
    // "HEAD" says nothing by itself, and in a rebase it is not the person's own branch.
    current: (place.current === 'HEAD' || !place.current) && file?.head ? file.head : place.current || 'HEAD',
    // The commit is in the marker itself.
    incoming: file?.own ?? place.incoming,
  })

  const choose = (place: ConflictPlace, choice: ConflictChoice) => {
    const kept = chosenLines(model.getLinesContent(), place, choice)
    const last = place.end === model.getLineCount()
    const eol = model.getEOL()
    const range = last ? new api.Range(place.start, 1, place.end, model.getLineMaxColumn(place.end)) : new api.Range(place.start, 1, place.end + 1, 1)
    editor.pushUndoStop()
    editor.executeEdits('resolve-conflict', [{ range, text: kept.join(eol) + (kept.length && !last ? eol : '') }])
    editor.pushUndoStop()
    editor.setPosition({ lineNumber: Math.min(place.start, model.getLineCount()), column: 1 })
    editor.focus()
  }

  const buttons = (place: ConflictPlace): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'conflict-choices'
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', t('Merge conflict'))
    const { current, incoming } = names(place)
    for (const [choice, label] of CHOICES) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = t(label)
      button.title = choice === 'current' ? current : choice === 'incoming' ? incoming : `${current} + ${incoming}`
      // Pressing must not move the cursor of the editor below.
      button.addEventListener('mousedown', (e) => e.preventDefault())
      button.addEventListener('click', () => choose(place, choice))
      row.appendChild(button)
    }
    return row
  }

  const draw = () => {
    const found = file ? readConflicts(model.getLinesContent()) : { places: [], broken: null }
    const now = JSON.stringify([file, found])
    if (now === drawn) return
    drawn = now
    places = found.places
    for (const widget of widgets) editor.removeContentWidget(widget)
    widgets = places.map((place, i) => {
      const node = buttons(place)
      return {
        getId: () => `oyakata.conflict-${i}`,
        getDomNode: () => node,
        getPosition: () => ({ position: { lineNumber: place.start, column: 1 }, preference: [api.editor.ContentWidgetPositionPreference.ABOVE] }),
      }
    })
    editor.changeViewZones((change) => {
      for (const zone of zones) change.removeZone(zone)
      zones = places.map((place) => change.addZone({ afterLineNumber: place.start - 1, heightInPx: ROW_HEIGHT, domNode: document.createElement('div') }))
    })
    const lines = (from: number, to: number, className: string): Monaco.editor.IModelDeltaDecoration[] =>
      from > to ? [] : [{ range: new api.Range(from, 1, to, 1), options: { isWholeLine: true, className } }]
    const name = (line: number, content: string): Monaco.editor.IModelDeltaDecoration => {
      const column = model.getLineMaxColumn(line)
      return { range: new api.Range(line, column, line, column), options: {
        showIfCollapsed: true, after: { content: '    ' + content, inlineClassName: 'conflict-name', cursorStops: api.editor.InjectedTextCursorStops.None },
      } }
    }
    colors.set(places.flatMap((place) => [
      ...lines(place.start, place.start, 'conflict-current-mark'),
      ...lines(place.start + 1, (place.base ?? place.middle) - 1, 'conflict-current'),
      ...lines(place.middle + 1, place.end - 1, 'conflict-incoming'),
      ...lines(place.end, place.end, 'conflict-incoming-mark'),
      name(place.start, t('Current ({name})', { name: names(place).current })),
      name(place.end, t('Incoming ({name})', { name: names(place).incoming })),
    ]))
    for (const widget of widgets) editor.addContentWidget(widget)
    tell(file && { file, count: places.length, broken: found.broken !== null })
  }

  let asking = false
  let again = false
  const ask = async () => {
    if (asking) { again = true; return }
    asking = true
    const answer = await window.oyakata.fileConflict(path).catch(() => null)
    asking = false
    if (!live) return
    file = answer
    draw()
    if (again) { again = false; void ask() }
  }
  const marked = (text: string) => text.includes('<<<<<<<') || text.includes('>>>>>>>')
  const edits = model.onDidChangeContent((e) => {
    draw()
    // A merge begun while the file was open reaches it as text.
    if (file || !e.changes.some((change) => marked(change.text))) return
    seen = true
    void ask()
  })
  /** Only a file that has held markers is asked about: not every file open, at every change in the folder. */
  let seen = marked(model.getValue())
  if (seen) void ask()

  return {
    go: (way) => {
      const at = editor.getPosition()?.lineNumber ?? 1
      const next = way === 1 ? places.find((place) => place.start > at) ?? places[0] : places.findLast((place) => place.start < at) ?? places.at(-1)
      if (!next) return
      editor.setPosition({ lineNumber: next.start, column: 1 })
      editor.revealLineInCenterIfOutsideViewport(next.start)
    },
    ask: () => { if (seen) void ask() },
    stop: () => {
      live = false
      edits.dispose()
      colors.clear()
      for (const widget of widgets) editor.removeContentWidget(widget)
      editor.changeViewZones((change) => { for (const zone of zones) change.removeZone(zone) })
    },
  }
}
