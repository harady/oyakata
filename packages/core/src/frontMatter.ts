// A Markdown file may begin with a block of settings between two `---` lines (YAML front matter).
// The preview shows it apart from the text, folded away at a click.

/**
 * The front matter at the very start of a Markdown text, and the text after it. `front` is null
 * when there is none: the block must open on the first line with `---`, close on a line of `---`
 * (or `...`), and be a closed block (an opening line alone is a rule, not front matter).
 */
export function splitFrontMatter(text: string): { front: string | null; body: string } {
  const withoutMark = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const lines = withoutMark.split('\n')
  if (!/^---[ \t]*\r?$/.test(lines[0] ?? '')) return { front: null, body: text }
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*\r?$/.test(lines[i]!)) {
      return { front: lines.slice(1, i).join('\n').replace(/\r$/gm, ''), body: lines.slice(i + 1).join('\n') }
    }
  }
  return { front: null, body: text }
}
