import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { commandKey } from '@oyakata/core'
import type { DiffLine } from '@oyakata/core'
import type { DiffHit } from './changesFind'
import { lineToOpen, placeAfter } from './diffPlace'
import { t } from './i18n'
import { createListeners } from './listeners'
import { diffRows } from './diffRows'
import { linesBetween } from './diffLines'
import { changedWordsOf, type WordMarks } from './changedWords'
import { loadJson, saveJson } from './storage'

// How diffs are shown, the same for every diff and kept for this viewer: line numbers, wrapping, and
// the file before and after side by side.
interface DiffPrefs {
  numbers: boolean
  wrap: boolean
  split: boolean
}
const DIFF_PREFS_KEY = 'oyakata.diffView'
let diffPrefs: DiffPrefs = (() => {
  const saved = (loadJson(DIFF_PREFS_KEY) ?? {}) as Partial<DiffPrefs>
  return { numbers: saved.numbers !== false, wrap: saved.wrap !== false, split: saved.split === true }
})()
const diffPrefListeners = createListeners()
function setDiffPrefs(next: DiffPrefs): void {
  diffPrefs = next
  saveJson(DIFF_PREFS_KEY, next)
  diffPrefListeners.tell()
}
function useDiffPrefs(): DiffPrefs {
  return useSyncExternalStore(diffPrefListeners.subscribe, () => diffPrefs)
}

/** Where each change (a run of added and removed lines) starts, and the line after it ends. */
function changeRuns(lines: readonly DiffLine[]): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  lines.forEach((l, i) => {
    const changed = l.kind === 'add' || l.kind === 'del'
    const last = runs[runs.length - 1]
    if (changed && last && last.end === i) last.end = i + 1
    else if (changed) runs.push({ start: i, end: i + 1 })
  })
  return runs
}

/** A line's text from `from` up to `to`, the words of it that changed marked. */
function marked(text: string, marks: WordMarks | undefined, from = 0, to = text.length): ReactNode {
  if (!marks) return text.slice(from, to)
  const parts: ReactNode[] = []
  let at = from
  for (const mark of marks) {
    const start = Math.max(mark.start, at)
    const end = Math.min(mark.end, to)
    if (start >= end) continue
    parts.push(text.slice(at, start), <span key={start} className="diff-word">{text.slice(start, end)}</span>)
    at = end
  }
  parts.push(text.slice(at, to))
  return parts
}

/** The least width a diff is shown side by side in: narrower, it is one column, and the choice is not offered. */
export const SPLIT_MIN_WIDTH = 600

/** Notes on a diff's lines (see diffNotes.tsx): what shows under a line, and leaving one on it. */
export interface DiffLineNotes {
  /** Under a line: its notes, and the box while one is being written there. */
  under: (line: DiffLine) => ReactNode
  /** A note begun on a line (one in the file as changed: kept or added). */
  onAdd: (line: DiffLine) => void
  /** Whether one can be left on a line; on every line of the file as changed when not said. */
  takes?: (line: DiffLine) => boolean
  /** What the + says, when it is not a note for the agent. */
  addLabel?: (line: number) => string
  /** Where one can be on several lines: the + is dragged over them, or another + pressed with Shift. */
  several?: {
    /** What the + shows when pointed at. */
    title: (line: number) => string
    /** `more`: the one being written is on these now. */
    onAdd: (lines: readonly DiffLine[], more: boolean) => void
    /** The lines of the one being written. */
    writing: () => { start: number; line: number } | undefined
    /** Whether one is being written on this line, among others. */
    chosen: (line: DiffLine) => boolean
  }
}

/**
 * Changed lines, marked as added (+), removed (−) or kept, with their numbers in the file when
 * known; in a line that changed, the words that did are marked too. Its bar steps through the changes (also F7 and Shift+F7 while the diff has the focus)
 * and turns line numbers and wrapping on and off. With `notes`, a line of the file as changed
 * takes a note (its + in the margin), shown under it.
 */
export function DiffView(props: {
  lines: readonly DiffLine[]
  notes?: DiffLineNotes
  lineControls?: ReadonlyMap<number, ReactNode>
  ignoreTrim?: boolean
  trimUnavailable?: boolean
  onToggleIgnoreTrim?: () => void
  findMatch?: DiffHit
  /** Given a function that tells the file's line for what is in sight of the diff (none for a file with no line left). */
  lineInSight?: RefObject<(() => number | undefined) | null>
}) {
  const prefs = useDiffPrefs()
  const ref = useRef<HTMLPreElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [roomy, setRoomy] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const look = () => setRoomy(el.clientWidth >= SPLIT_MIN_WIDTH)
    look()
    const watch = new ResizeObserver(look)
    watch.observe(el)
    return () => watch.disconnect()
  }, [props.lines.length > 0])
  const split = prefs.split && roomy
  const rows = useMemo(() => (split ? diffRows(props.lines) : null), [split, props.lines])
  const words = useMemo(() => changedWordsOf(props.lines), [props.lines])
  // The row each line is on, for stepping through the changes.
  const rowOf = useMemo(() => {
    if (!rows) return null
    const of: number[] = []
    rows.forEach((r, n) => { for (const i of [r.left, r.right, r.gap]) if (i !== undefined) of[i] = n })
    return of
  }, [rows])
  const mark = useRef<HTMLElement>(null)
  const [chosen, setAt] = useState(-1)
  const hasNotes = !!props.notes
  const takes = (l: DiffLine) => l.newNo !== undefined && (props.notes?.takes?.(l) ?? true)
  // The lines the + is being dragged over: from the one it was pressed on.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const dragged = useRef(drag)
  const dragTo = (next: typeof drag) => {
    dragged.current = next
    setDrag(next)
  }
  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => {
      const row = e.target instanceof Element && e.target.closest('.diff-pair, .diff > .diff-line')
      const add = row && ref.current?.contains(row) ? row.querySelector<HTMLElement>('.diff-note-add') : null
      const was = dragged.current
      const to = Number(add?.dataset.line)
      if (add && was && was.to !== to) dragTo({ ...was, to })
    }
    const end = () => {
      const was = dragged.current
      dragTo(null)
      // Let go where it was pressed, it is a press of the button.
      if (was && was.to !== was.from) props.notes?.several?.onAdd(linesBetween(props.lines, was.from, was.to, takes), false)
    }
    const stop = () => dragTo(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
    }
  }, [!drag, props.lines, props.notes])
  const over = drag && new Set(linesBetween(props.lines, drag.from, drag.to, takes))
  const isChosen = (l: DiffLine) => over ? over.has(l) : !!props.notes?.several?.chosen(l)
  const addNote = (l: DiffLine, i: number, more: boolean) => {
    const several = props.notes?.several
    const at = more ? several?.writing() : undefined
    const start = at ? props.lines.findIndex((x) => x.newNo === at.start) : -1
    if (!several || !at || start < 0) return props.notes?.onAdd(l)
    several.onAdd(linesBetween(props.lines, i < start ? props.lines.findIndex((x) => x.newNo === at.line) : start, i, takes), true)
  }
  const lineKeys = useMemo(() => {
    if (!hasNotes) return undefined
    const occurrences = new Map<string, number>()
    return props.lines.map((line, index) => {
      const coordinate = line.newNo !== undefined ? `after:${line.newNo}` : line.oldNo !== undefined ? `before:${line.oldNo}` : null
      if (coordinate === null) return index
      // An editor belongs to a file line, even when revealing context moves its displayed row.
      const occurrence = occurrences.get(coordinate) ?? 0
      occurrences.set(coordinate, occurrence + 1)
      return `${coordinate}:${occurrence}`
    })
  }, [hasNotes, props.lines])
  const runs = changeRuns(props.lines)
  // The lines can be replaced (an edit's result brings its line numbers) with fewer changes.
  const at = chosen < runs.length ? chosen : -1
  const known = props.lines.some((l) => l.oldNo !== undefined || l.newNo !== undefined)
  const numbers = known && prefs.numbers
  // The first line in sight, so that it stays there as lines come and go above it.
  const reading = useRef<{ lines: readonly DiffLine[]; line: number; above: number } | null>(null)
  const noteReading = () => {
    const pre = ref.current
    if (!pre) return
    const top = pre.scrollTop
    let low = 0
    let high = pre.children.length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      const row = pre.children[middle] as HTMLElement
      if (row.offsetTop + row.offsetHeight > top) high = middle
      else low = middle + 1
    }
    const row = pre.children[low] as HTMLElement | undefined
    const line = rows ? (rows[low]?.right ?? rows[low]?.left ?? rows[low]?.gap) : low
    // At its very top, what is added there is to be seen.
    reading.current = top > 0 && row && line !== undefined ? { lines: props.lines, line, above: top - row.offsetTop } : null
  }
  const shownLines = useRef(props.lines)
  useLayoutEffect(() => {
    const before = shownLines.current
    shownLines.current = props.lines
    if (before === props.lines) return
    if (chosen >= 0) {
      const start = changeRuns(before)[chosen]?.start
      const line = start === undefined ? -1 : placeAfter(before, props.lines, start)
      setAt(runs.findIndex((run) => line >= run.start && line < run.end))
    }
    const pre = ref.current
    const was = reading.current
    if (!pre || was?.lines !== before) return
    const line = placeAfter(before, props.lines, was.line)
    const row = pre.children[rowOf ? rowOf[line]! : line] as HTMLElement | undefined
    if (row) pre.scrollTop = row.offsetTop + was.above
    noteReading()
  }, [props.lines])
  useLayoutEffect(() => { if (props.findMatch?.step) mark.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [props.findMatch?.step])
  if (!props.lines.length) return null
  const go = (step: 1 | -1) => {
    if (!runs.length) return
    const next = at < 0 ? (step > 0 ? 0 : runs.length - 1) : (at + step + runs.length) % runs.length
    setAt(next)
    const pre = ref.current
    const start = runs[next]!.start
    const line = pre?.children[rowOf ? rowOf[start]! : start] as HTMLElement | undefined
    // The diff is the lines' offset parent (position: relative), so offsetTop is from its top.
    if (pre && line) pre.scrollTop = line.offsetTop - 6
    // In Changes the diff can reach below the panel: the change stepped to is brought into that too, its first line last so that it wins.
    if (pre && line && pre.closest('.changes-view')) {
      const end = runs[next]!.end - 1
      pre.children[rowOf ? rowOf[end]! : end]?.scrollIntoView({ block: 'nearest' })
      line.scrollIntoView({ block: 'nearest' })
    }
  }
  const current = at >= 0 ? runs[at] : undefined
  if (props.lineInSight) props.lineInSight.current = () => {
    const pre = ref.current
    if (!pre) return undefined
    // The diff has a scrollbar of its own, and may be partly out of its panel's.
    const box = pre.getBoundingClientRect()
    const panel = pre.closest('.changes-view')?.getBoundingClientRect() ?? box
    const top = Math.max(box.top, panel.top)
    const bottom = Math.min(box.bottom, panel.bottom)
    const inSight = (line: number) => {
      const row = pre.children[rowOf ? rowOf[line]! : line]?.getBoundingClientRect()
      return !!row && row.bottom > top + 1 && row.top < bottom - 1
    }
    return lineToOpen(props.lines, inSight, current?.start)
  }
  const isCurrent = (i: number | undefined) => i !== undefined && !!current && i >= current.start && i < current.end
  /**
   * What a line shows: its controls (`controls`), the + that leaves a note on it, its numbers, its mark and its
   * text. In one half of a row (`side`), only that side's number, and a note's + only on the file as changed.
   */
  const body = (l: DiffLine, i: number, side?: 'left' | 'right', controls = true) => (
    <>
      {controls && props.lineControls?.get(i)}
      {props.notes && takes(l) && l.newNo !== undefined && side !== 'left' && (
        <button
          type="button"
          className="diff-note-add"
          aria-label={props.notes.addLabel?.(l.newNo) ?? t('Add a note on line {n}', { n: l.newNo })}
          title={props.notes.several?.title(l.newNo) ?? props.notes.addLabel?.(l.newNo) ?? t('Add a note on line {n}', { n: l.newNo })}
          aria-keyshortcuts="C"
          data-line={i}
          onPointerDown={(e) => { if (props.notes?.several && e.button === 0 && !e.shiftKey) dragTo({ from: i, to: i }) }}
          onClick={(e) => addNote(l, i, e.shiftKey)}
          onKeyDown={(e) => {
            if (e.key !== 'c' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            if (!e.repeat) props.notes?.onAdd(l)
          }}
        />
      )}
      {numbers && (side
        ? <span className="diff-no">{(side === 'left' ? l.oldNo : l.newNo) ?? ''}</span>
        : <>
          <span className="diff-no">{l.oldNo ?? ''}</span>
          <span className="diff-no">{l.newNo ?? ''}</span>
        </>)}
      {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
      {' '}{props.findMatch?.line === i ? <>
        {marked(l.text, words.get(i), 0, props.findMatch.start)}
        <mark className="diff-find-hit" ref={mark}>{marked(l.text, words.get(i), props.findMatch.start, props.findMatch.end)}</mark>
        {marked(l.text, words.get(i), props.findMatch.end)}
      </> : marked(l.text, words.get(i))}
      {'\n'}
    </>
  )
  /** One half of a row side by side: the line, or nothing (a line removed or added with none beside it). */
  const cell = (i: number | undefined, side: 'left' | 'right', controls: boolean) => {
    if (i === undefined) return <span className="diff-line none">{'\n'}</span>
    const l = props.lines[i]!
    return <span className={`diff-line ${l.kind} ${side === 'right' && isChosen(l) ? 'chosen' : ''}`}>{body(l, i, side, controls)}</span>
  }
  return (
    <div className="diff-box" ref={box}>
      <div className="diff-tools" role="toolbar" aria-label={t('Diff')}>
        {runs.length > 0 && (
          <span className="diff-count" aria-live="polite">
            {at >= 0 ? t('{n} of {total}', { n: at + 1, total: runs.length }) : t(runs.length === 1 ? '1 change' : '{n} changes', { n: runs.length })}
          </span>
        )}
        <button className="mini" disabled={runs.length === 0} title={t('Previous change (Shift+F7)')} aria-label={t('Previous change')} onClick={() => go(-1)}>
          ↑
        </button>
        <button className="mini" disabled={runs.length === 0} title={t('Next change (F7)')} aria-label={t('Next change')} onClick={() => go(1)}>
          ↓
        </button>
        <button
          className="mini"
          aria-pressed={numbers}
          disabled={!known}
          aria-label={t('Line numbers')}
          title={known ? t('Line numbers') : t('Line numbers are not known for this change')}
          onClick={() => setDiffPrefs({ ...prefs, numbers: !prefs.numbers })}
        >
          #
        </button>
        <button className="mini" aria-pressed={prefs.wrap} title={t('Wrap long lines')} aria-label={t('Wrap long lines')} onClick={() => setDiffPrefs({ ...prefs, wrap: !prefs.wrap })}>
          ↩
        </button>
        {roomy && (
          <button className="mini" aria-pressed={split} title={t('Before and after side by side')} aria-label={t('Before and after side by side')} onClick={() => setDiffPrefs({ ...prefs, split: !prefs.split })}>
            ◫
          </button>
        )}
        {props.onToggleIgnoreTrim && (
          <button
            className="mini"
            disabled={props.trimUnavailable}
            aria-pressed={props.ignoreTrim}
            title={t('Hide changes to leading and trailing whitespace')}
            aria-label={t('Hide changes to leading and trailing whitespace')}
            onClick={props.onToggleIgnoreTrim}
          >¶</button>
        )}
      </div>
      {props.trimUnavailable && (
        <p className="changes-note">{t('This diff is truncated. Hiding whitespace-only changes is unavailable.')}</p>
      )}
      {props.ignoreTrim && runs.length === 0 && (
        <p className="changes-note">{t('Only leading or trailing whitespace changed.')}</p>
      )}
      <pre
        ref={ref}
        className={`diff ${prefs.wrap ? '' : 'nowrap'} ${numbers ? 'numbered' : ''} ${split ? 'side-by-side' : ''} ${drag ? 'choosing' : ''}`}
        tabIndex={0}
        aria-label={t('Changes')}
        onScroll={noteReading}
        onKeyDown={(e) => {
          // Ctrl+Shift+A: a note on the change shown now (the first one before any is stepped to),
          // on the diff itself; the box being written in keeps its own keys.
          const noteKey = !e.altKey && (
            commandKey(e) && e.shiftKey && e.key.toLowerCase() === 'a' ||
            !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'c'
          )
          if (props.notes && e.target === e.currentTarget && noteKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            const run = current ?? runs[0]
            const line = run ? props.lines.slice(run.start, run.end).find(takes) : props.lines.find(takes)
            if (line) {
              e.preventDefault()
              props.notes.onAdd(line)
            }
            return
          }
          if (e.key !== 'F7') return
          e.preventDefault()
          go(e.shiftKey ? -1 : 1)
        }}
      >
        {rows ? rows.map((r, n) => r.gap !== undefined ? (
          <span key={'gap-' + r.gap} className="diff-line gap">
            {props.lineControls?.get(r.gap) ?? '⋯'}{'\n'}
          </span>
        ) : (
          <span key={lineKeys?.[r.right ?? r.left!] ?? n} className={`diff-pair ${isCurrent(r.left) || isCurrent(r.right) ? 'current' : ''}`}>
            {cell(r.left, 'left', r.right !== r.left)}
            {cell(r.right, 'right', true)}
            {props.notes && (
              <span className="diff-pair-notes">
                {r.left !== undefined && r.left !== r.right && props.notes.under(props.lines[r.left]!)}
                {r.right !== undefined && props.notes.under(props.lines[r.right]!)}
              </span>
            )}
          </span>
        )) : props.lines.map((l, i) =>
          l.kind === 'gap' ? (
            <span key={i} className="diff-line gap">
              {props.lineControls?.get(i) ?? '⋯'}{'\n'}
            </span>
          ) : (
            <span key={lineKeys?.[i] ?? i} className={`diff-line ${l.kind} ${isCurrent(i) ? 'current' : ''} ${isChosen(l) ? 'chosen' : ''}`}>
              {body(l, i)}
              {/* Inside the line, so the lines stay the diff's children one for one (stepping through changes counts them). */}
              {props.notes?.under(l)}
            </span>
          ),
        )}
      </pre>
    </div>
  )
}
