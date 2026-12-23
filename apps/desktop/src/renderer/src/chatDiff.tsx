import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { commandKey } from '@oyakata/core'
import type { DiffLine } from '@oyakata/core'
import type { DiffHit } from './changesFind'
import { t } from './i18n'
import { createListeners } from './listeners'
import { loadJson, saveJson } from './storage'

// How diffs are shown, the same for every diff and kept for this viewer: line numbers and wrapping.
interface DiffPrefs {
  numbers: boolean
  wrap: boolean
}
const DIFF_PREFS_KEY = 'oyakata.diffView'
let diffPrefs: DiffPrefs = (() => {
  const saved = (loadJson(DIFF_PREFS_KEY) ?? {}) as Partial<DiffPrefs>
  return { numbers: saved.numbers !== false, wrap: saved.wrap !== false }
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

/** Notes on a diff's lines (see diffNotes.tsx): what shows under a line, and leaving one on it. */
export interface DiffLineNotes {
  /** Under a line: its notes, and the box while one is being written there. */
  under: (line: DiffLine) => ReactNode
  /** A note begun on a line (one in the file as changed: kept or added). */
  onAdd: (line: DiffLine) => void
  /** What the + says, when it is not a note for the agent. */
  addLabel?: (line: number) => string
}

/**
 * Changed lines, marked as added (+), removed (−) or kept, with their numbers in the file when
 * known. Its bar steps through the changes (also F7 and Shift+F7 while the diff has the focus)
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
}) {
  const prefs = useDiffPrefs()
  const ref = useRef<HTMLPreElement>(null)
  const mark = useRef<HTMLElement>(null)
  const [chosen, setAt] = useState(-1)
  const hasNotes = !!props.notes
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
  useLayoutEffect(() => { mark.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [props.findMatch])
  if (!props.lines.length) return null
  const go = (step: 1 | -1) => {
    if (!runs.length) return
    const next = at < 0 ? (step > 0 ? 0 : runs.length - 1) : (at + step + runs.length) % runs.length
    setAt(next)
    const pre = ref.current
    const line = pre?.children[runs[next]!.start] as HTMLElement | undefined
    // The diff is the lines' offset parent (position: relative), so offsetTop is from its top.
    if (pre && line) pre.scrollTop = line.offsetTop - 6
  }
  const current = at >= 0 ? runs[at] : undefined
  return (
    <div className="diff-box">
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
        className={`diff ${prefs.wrap ? '' : 'nowrap'} ${numbers ? 'numbered' : ''}`}
        tabIndex={0}
        aria-label={t('Changes')}
        onKeyDown={(e) => {
          // Ctrl+Shift+A: a note on the change shown now (the first one before any is stepped to),
          // on the diff itself; the box being written in keeps its own keys.
          const noteKey = !e.altKey && (
            commandKey(e) && e.shiftKey && e.key.toLowerCase() === 'a' ||
            !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'c'
          )
          if (props.notes && e.target === e.currentTarget && noteKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            const run = current ?? runs[0]
            const line = run ? props.lines.slice(run.start, run.end).find((l) => l.newNo !== undefined) : props.lines.find((l) => l.newNo !== undefined)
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
        {props.lines.map((l, i) =>
          l.kind === 'gap' ? (
            <span key={i} className="diff-line gap">
              {props.lineControls?.get(i) ?? '⋯'}{'\n'}
            </span>
          ) : (
            <span key={lineKeys?.[i] ?? i} className={`diff-line ${l.kind} ${current && i >= current.start && i < current.end ? 'current' : ''}`}>
              {props.lineControls?.get(i)}
              {props.notes && l.newNo !== undefined && (
                <button
                  type="button"
                  className="diff-note-add"
                  aria-label={props.notes.addLabel?.(l.newNo) ?? t('Add a note on line {n}', { n: l.newNo })}
                  title={props.notes.addLabel?.(l.newNo) ?? t('Add a note on line {n}', { n: l.newNo })}
                  aria-keyshortcuts="C"
                  onClick={() => props.notes?.onAdd(l)}
                  onKeyDown={(e) => {
                    if (e.key !== 'c' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                    e.preventDefault()
                    if (!e.repeat) props.notes?.onAdd(l)
                  }}
                />
              )}
              {numbers && (
                <>
                  <span className="diff-no">{l.oldNo ?? ''}</span>
                  <span className="diff-no">{l.newNo ?? ''}</span>
                </>
              )}
              {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
              {' '}{props.findMatch?.line === i ? <>
                {l.text.slice(0, props.findMatch.start)}
                <mark className="diff-find-hit" ref={mark}>{l.text.slice(props.findMatch.start, props.findMatch.end)}</mark>
                {l.text.slice(props.findMatch.end)}
              </> : l.text}
              {'\n'}
              {/* Inside the line, so the lines stay the diff's children one for one (stepping through changes counts them). */}
              {props.notes?.under(l)}
            </span>
          ),
        )}
      </pre>
    </div>
  )
}
