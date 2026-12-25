// Review suggestions are line replacements on the right of a diff. Never infer their
// range from the shortened lines shown above a conversation, or from an outdated line.
export interface SuggestionRange {
  start: number
  before: string[]
}

export type SuggestionPart = { words: string } | { after: string[] }

/** Keep other fences intact, including examples of suggestions within a longer fence. */
export function suggestionParts(body: string): SuggestionPart[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const parts: SuggestionPart[] = []
  let from = 0
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]!)
    if (!open) continue
    const fence = open[1]!
    const first = i
    while (++i < lines.length) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!)
      if (close?.[1]?.startsWith(fence)) break
    }
    if (i === lines.length || open[2]!.trim() !== 'suggestion' || !lines[first]!.startsWith(fence)) continue
    if (first > from) parts.push({ words: lines.slice(from, first).join('\n') })
    parts.push({ after: lines.slice(first + 1, i) })
    from = i + 1
  }
  if (from < lines.length) parts.push({ words: lines.slice(from).join('\n') })
  return parts
}

/** The block that suggests other words for these lines, with the lines as they are to begin with. */
export function suggestionFor(text: string): string {
  const code = text.replace(/\r(?=\n|$)/g, '')
  const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/^ {0,3}(`{3,})/gm)].map((m) => m[1]!.length + 1)))
  return `${fence}suggestion\n${code}\n${fence}`
}

export function suggestionRange(row: {
  side?: unknown; start_side?: unknown; start_line?: number | null; line?: number | null
  diff_hunk?: string; body?: string; path?: string; subject_type?: unknown
}): SuggestionRange | undefined {
  const end = row.line
  const start = row.start_line ?? end
  if (!start || !end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end ||
      row.side !== 'RIGHT' || (row.start_side != null && row.start_side !== 'RIGHT') || row.subject_type === 'file' ||
      !row.body || row.body.length > 8000 || !row.path || row.path.length > 1000 || typeof row.diff_hunk !== 'string' ||
      !row.body.includes('suggestion') || !suggestionParts(row.body).some((part) => 'after' in part)) return
  const [header, ...lines] = row.diff_hunk.split(/\r?\n/)
  const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(header!)
  if (!match) return
  let at = Number(match[1])
  if (at > start || end >= at + Number(match[2] ?? 1)) return
  const before: string[] = []
  for (const line of lines) {
    if (line.startsWith('-') || line.startsWith('\\ ')) continue
    if (!/^[ +]/.test(line)) return
    if (at >= start) before.push(line.slice(1))
    if (at++ === end) {
      if (start === 1) before[0] = before[0]!.replace(/^\uFEFF/, '')
      if (before.join('\n').length <= 8000) return { start, before }
      return
    }
  }
}

/** Replace exactly these lines, leaving every byte on either side and the final newline alone. */
export function replaceSuggestion(text: string, { start, before }: SuggestionRange, after: string[]): string | null {
  let from = 0
  for (let line = 1; line < start; line++) {
    from = text.indexOf('\n', from) + 1
    if (!from) return null
  }
  let to = from
  let ending = ''
  for (const expected of before) {
    if (to >= text.length) return null
    const newline = text.indexOf('\n', to)
    ending = newline < 0 ? '' : text[newline - 1] === '\r' ? '\r\n' : '\n'
    const end = newline < 0 ? text.length : newline + 1
    if (text.slice(to, end - ending.length) !== expected) return null
    to = end
  }
  const eol = ending || text.match(/\r?\n/)?.[0] || '\n'
  const prefix = text.slice(0, from)
  if (!after.length && !ending) return prefix.replace(/\r?\n$/, '')
  return prefix + (after.length ? after.join(eol) + ending : '') + text.slice(to)
}
