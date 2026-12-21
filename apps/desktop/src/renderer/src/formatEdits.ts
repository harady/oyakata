// What a formatter's answer changes in a file. No imports: the unit test loads it as it is.

export type Formatter = 'json' | 'css' | 'scss' | 'less' | 'html' | 'typescript' | 'javascript'

const EXTENSIONS: Record<string, Formatter> = {
  json: 'json', jsonc: 'json',
  css: 'css', scss: 'scss', less: 'less',
  html: 'html', htm: 'html',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
}

/** The built-in formatter for a file, going by its name; null when there is none. */
export function formatterFor(path: string): Formatter | null {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase()
  return (extension && EXTENSIONS[extension]) || null
}

/** Offsets into the text as it was, and what goes between them. */
export interface TextChange {
  start: number
  end: number
  text: string
}

/**
 * The changes narrowed to what differs, so that the cursor stays put where the text is the same
 * (a formatter may answer with the whole file). Line ends are the file's own, and a file that
 * ended with one still does.
 */
export function narrowChanges(source: string, changes: readonly TextChange[], eol: string): TextChange[] {
  const narrowed: TextChange[] = []
  for (const change of changes) {
    let { start, end } = change
    let text = change.text.replace(/\r\n|\r|\n/g, eol)
    if (end === source.length && source.endsWith(eol) && !text.endsWith(eol) && (text || !source.slice(0, start).endsWith(eol))) text += eol
    let same = 0
    while (start + same < end && same < text.length && source[start + same] === text[same]) same++
    // Never between the two characters of a CRLF.
    if (same && source[start + same - 1] === '\r') same--
    start += same
    text = text.slice(same)
    let back = 0
    while (end - back > start && back < text.length && source[end - back - 1] === text[text.length - back - 1]) back++
    if (back && source[end - back] === '\n' && source[end - back - 1] === '\r') back--
    end -= back
    text = text.slice(0, text.length - back)
    if (start !== end || text) narrowed.push({ start, end, text })
  }
  return narrowed
}
