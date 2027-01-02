// How a chat writes things in short: numbers, times, paths, a run of tool calls, and code to copy;
// and which images it shows. Plain functions, used by several of its parts.
import type { ToolKind } from '@oyakata/core'
import { currentLanguage, t } from './i18n'

/** Code copied from the chat, with the line endings the platform's editors expect. */
export function clipboardCode(code: string): string {
  return navigator.userAgent.includes('Windows') ? code.replace(/\r?\n/g, '\r\n') : code
}

/** A count in the language's short form, to three figures: 108K, or 10.8万 in Japanese. */
export function compactNumber(n: number): string {
  return new Intl.NumberFormat(currentLanguage(), { notation: 'compact', maximumSignificantDigits: 3 }).format(n)
}

/** 7s, 1m 05s, 1h 02m: short, as the turn's time is shown while it runs. */
export function elapsedText(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const m = Math.floor(seconds / 60)
  if (m < 60) return `${m}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** 10m, 1m 30s, 1h 30m, 1500ms: a length of time that was asked for, to the last digit. */
export function exactTime(ms: number): string {
  if (ms % 1000) return `${ms}ms`
  const s = ms / 1000
  return [[Math.floor(s / 3600), 'h'], [Math.floor(s / 60) % 60, 'm'], [s % 60, 's']].flatMap(([n, unit]) => (n ? [`${n}${unit}`] : [])).join(' ')
}

/** A path as short as it can be: from the session's folder when it is inside it. */
export function shortPath(path: string, folder: string): string {
  const norm = (p: string) => p.replace(/\\/g, '/')
  const p = norm(path)
  const f = norm(folder).replace(/\/$/, '')
  return f && p.toLowerCase().startsWith(`${f.toLowerCase()}/`) ? p.slice(f.length + 1) : p
}

/** What a run of tool calls did, in words: "Read 2 files · Ran 1 command". */
export function runSentence(kinds: readonly { kind: ToolKind; count: number }[]): string {
  const words: Record<ToolKind, [string, string]> = {
    read: ['Read 1 file', 'Read {n} files'],
    search: ['Searched once', 'Searched {n} times'],
    edit: ['Edited 1 file', 'Edited {n} files'],
    run: ['Ran 1 command', 'Ran {n} commands'],
    fetch: ['Fetched 1 page', 'Fetched {n} pages'],
    agent: ['Ran 1 agent', 'Ran {n} agents'],
    image: ['Generated 1 image', 'Generated {n} images'],
    other: ['1 other tool call', '{n} other tool calls'],
  }
  return kinds.map(({ kind, count }) => t(words[kind][count === 1 ? 0 : 1], { n: count })).join(' · ')
}

export const SAFE_IMAGE = /^(https?:|data:image\/(png|jpeg|gif|webp);base64,)/

/** An image of the chat: a pasted one as its data, or one a tool gave as the app's address for it. */
export const SAFE_CHAT_IMAGE = /^(data:image\/(png|jpeg|gif|webp);base64,|oyakata-image:\/\/(chat|codex|grok)\/)/
