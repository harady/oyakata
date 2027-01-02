import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEventHandler, type ReactNode } from 'react'
import type { DiffLine } from '@oyakata/core'
import { placeAfter } from './diffPlace'
import { t } from './i18n'
import { useKeptScroll } from './keptScroll'

const FIND_EVENT = 'oyakata:find-in-changes'
const MATCH_LIMIT = 1000

export interface DiffHit {
  line: number
  start: number
  end: number
  /** The step (or the search) that led to it, which brings it into view. None when the files changed under it. */
  step?: object
}

interface LoadedDiff {
  row: HTMLElement
  lines: readonly DiffLine[]
}

export const ChangesFindContext = createContext<{
  register: (diff: LoadedDiff) => () => void
  match?: DiffHit & { diff: LoadedDiff }
  registerOpen: () => () => void
  collapseVersion: number
} | null>(null)

/** Search the side panel only when the find shortcut was pressed inside it. */
export function requestChangesFind(target: EventTarget | null): boolean {
  const scope = target instanceof Element ? target.closest('.changes-find-scope') : null
  if (!scope) return false
  scope.dispatchEvent(new Event(FIND_EVENT))
  return true
}

function matchesIn(diffs: ReadonlySet<LoadedDiff>, query: string) {
  const matches: (DiffHit & { diff: LoadedDiff })[] = []
  if (!query) return matches
  const ordered = [...diffs].sort((a, b) => a.row.compareDocumentPosition(b.row) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
  const term = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  for (const diff of ordered) {
    for (const [line, row] of diff.lines.entries()) {
      if (row.kind === 'gap') continue
      for (const hit of row.text.matchAll(term)) {
        matches.push({ diff, line, start: hit.index, end: hit.index + hit[0].length })
        if (matches.length === MATCH_LIMIT) return matches
      }
    }
  }
  return matches
}

/** `place` names what is listed, so that how far down it was read is kept. */
export function ChangesFindScope({ children, onKeyDown, place }: { children: ReactNode; onKeyDown: KeyboardEventHandler<HTMLDivElement>; place: string }) {
  const [diffs, setDiffs] = useState<ReadonlySet<LoadedDiff>>(() => new Set())
  const [request, setRequest] = useState(0)
  const [openDiffs, setOpenDiffs] = useState(0)
  const [collapseVersion, setCollapseVersion] = useState(0)
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState({ index: 0 })
  const scope = useRef<HTMLDivElement>(null)
  useKeptScroll(scope, place)
  const search = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const register = useCallback((diff: LoadedDiff) => {
    setDiffs((current) => new Set(current).add(diff))
    return () => setDiffs((current) => {
      const next = new Set(current)
      next.delete(diff)
      return next
    })
  }, [])
  const registerOpen = useCallback(() => {
    setOpenDiffs((count) => count + 1)
    return () => setOpenDiffs((count) => count - 1)
  }, [])
  const matches = useMemo(() => matchesIn(diffs, query), [diffs, query])
  // The match last shown, for the same step: it is followed as the files change.
  const last = useRef<{ selection: object; hit: DiffHit & { diff: LoadedDiff } } | null>(null)
  const { selected, match } = useMemo(() => {
    const before = last.current?.selection === selection ? last.current.hit : undefined
    const followed = before ? matches.findIndex((m) => m.diff.row === before.diff.row && m.start === before.start &&
      m.line === placeAfter(before.diff.lines, m.diff.lines, before.line)) : -1
    const selected = followed >= 0 ? followed : Math.min(selection.index, matches.length - 1)
    const hit = request ? matches[selected] : undefined
    // Stepping to the same hit still reveals it if its file was collapsed.
    return { selected, match: hit && { ...hit, step: !before ? selection : followed >= 0 ? before.step : undefined } }
  }, [matches, request, selection])
  const chosen = useRef(selected)
  useLayoutEffect(() => {
    chosen.current = selected
    if (match) last.current = { selection, hit: match }
  }, [selected, match, selection])
  const context = useMemo(() => ({ register, match, registerOpen, collapseVersion }), [register, match, registerOpen, collapseVersion])
  useEffect(() => {
    const el = scope.current
    const open = () => {
      const focused = document.activeElement
      if (focused instanceof HTMLElement && focused !== search.current) opener.current = focused
      setRequest((current) => current + 1)
      setSelection({ index: Math.max(0, chosen.current) })
    }
    el?.addEventListener(FIND_EVENT, open)
    return () => el?.removeEventListener(FIND_EVENT, open)
  }, [])
  useLayoutEffect(() => {
    if (!request) return
    search.current?.focus()
    search.current?.select()
  }, [request])
  const step = (direction: 1 | -1) => {
    if (matches.length) setSelection({ index: (selected + direction + matches.length) % matches.length })
  }
  const close = () => {
    setRequest(0)
    setQuery('')
    setSelection({ index: 0 })
    opener.current?.focus({ preventScroll: true })
  }
  const count = !query ? '' : !match ? t('No results') : `${selected + 1} / ${matches.length}${matches.length === MATCH_LIMIT ? '+' : ''}`
  // How tall the panel is, for the diffs in it (a container query would also move what is fixed inside).
  useLayoutEffect(() => {
    const el = scope.current
    if (!el) return
    const watch = new ResizeObserver(() => el.style.setProperty('--changes-height', `${el.clientHeight}px`))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return (
    <ChangesFindContext.Provider value={context}>
      <div className="changes-view changes-find-scope" ref={scope} onKeyDown={onKeyDown}>
        {request > 0 && (
          <div className="terminal-search changes-find" role="search" onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              close()
            } else if (event.key === 'Enter' && event.target === search.current) {
              event.preventDefault()
              step(event.shiftKey ? -1 : 1)
            }
          }}>
            <input ref={search} aria-label={t('Find in loaded diffs')} placeholder={t('Find in loaded diffs')} maxLength={200}
              value={query} spellCheck={false} onChange={(event) => { setQuery(event.currentTarget.value); setSelection({ index: 0 }) }} />
            <span className="ts-count" aria-live="polite">{count}</span>
            <button className="mini" aria-label={t('Previous match')} title={t('Previous match')} disabled={!match} onClick={() => step(-1)}>↑</button>
            <button className="mini" aria-label={t('Next match')} title={t('Next match')} disabled={!match} onClick={() => step(1)}>↓</button>
            <button className="mini" aria-label={t('Close')} title={t('Close (Esc)')} onClick={close}>×</button>
          </div>
        )}
        {openDiffs > 0 && <div className="changes-review">
          <button type="button" className="mini" onClick={() => {
            scope.current?.querySelector<HTMLButtonElement>('.changes-file-row[aria-expanded="true"]')?.focus({ preventScroll: true })
            setCollapseVersion((version) => version + 1)
          }}>{t('Collapse all diffs')}</button>
        </div>}
        {children}
      </div>
    </ChangesFindContext.Provider>
  )
}
