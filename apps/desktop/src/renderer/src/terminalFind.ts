import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import type { TerminalPalette } from '@oyakata/core'
import { entries } from './terminalState'
import type { Drawing } from './terminalTypes'

/** How matches are marked, in each theme: all of them, and the current one more strongly. */
const SEARCH_MARKS = {
  light: { matchBackground: '#ffe9a8', activeMatchBackground: '#ffb84d', matchOverviewRuler: '#e0b000', activeMatchColorOverviewRuler: '#e07000' },
  dark: { matchBackground: '#5c4a12', activeMatchBackground: '#9a5a00', matchOverviewRuler: '#b08800', activeMatchColorOverviewRuler: '#e07000' },
} as const

function searchMarks(appearance: { theme: string; palette?: TerminalPalette; forcedColors: boolean }) {
  const foreground = appearance.palette?.foreground
  if (!foreground || appearance.forcedColors) return SEARCH_MARKS[appearance.theme === 'light' ? 'light' : 'dark']
  const rgb = Number.parseInt(foreground.slice(1), 16)
  const brightness = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)
  return SEARCH_MARKS[brightness < 128 ? 'light' : 'dark']
}

export interface FindOptions {
  caseSensitive: boolean
  regex: boolean
  /** While typing: stay on the current match when it still matches. */
  incremental?: boolean
}

function searchOf(e: Drawing): SearchAddon {
  if (!e.search) {
    e.search = new SearchAddon()
    e.term.loadAddon(e.search)
  }
  return e.search
}

/** Finds the next (1) or previous (-1) match in a session's terminal, marking them all. False when there is none. */
export function findMatch(sessionId: string, query: string, options: FindOptions, direction: 1 | -1, appearance: { theme: string; palette?: TerminalPalette; forcedColors: boolean }): boolean {
  const e = entries.get(sessionId)?.drawing
  if (!e || !query) return false
  const search = searchOf(e)
  const opts: ISearchOptions = {
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    incremental: options.incremental,
    decorations: searchMarks(appearance),
  }
  try {
    return direction > 0 ? search.findNext(query, opts) : search.findPrevious(query, opts)
  } catch {
    // A regular expression still being typed may not be valid yet.
    return false
  }
}

/** Takes the marks of a search away. */
export function clearSearch(sessionId: string): void {
  const e = entries.get(sessionId)?.drawing
  e?.search?.clearDecorations()
  e?.term.clearSelection()
}

/** Called with the current match (from 0) and how many there are, each time a search changes them. */
export function onSearchResults(sessionId: string, listener: (index: number, count: number) => void): () => void {
  const e = entries.get(sessionId)?.drawing
  if (!e) return () => {}
  const sub = searchOf(e).onDidChangeResults(({ resultIndex, resultCount }) => listener(resultIndex, resultCount))
  return () => sub.dispose()
}
