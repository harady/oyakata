// The other way formulas are marked: `\(x\)` in a line and `\[ … \]` on lines of their own, as LaTeX
// does and several models write. Markdown takes the backslash before a bracket for its own and drops
// it, so what was left was a formula as plain text, in brackets. They are turned into `$$` marks,
// which the Markdown reader knows, before it reads the text.

/** Code (a fenced block, or a span) and an escaped backslash, which stay as they are; then the two marks. */
const PARTS = /^[ \t>]*(`{3,}|~{3,})[^\n]*(?:\n(?![ \t>]*\1)[^\n]*)*(?:\n[^\n]*)?|(`+)(?!`)[^]*?[^`]\2(?!`)|\\\\|\\\(((?:\\[^)\n]|[^\\\n])+?)\\\)|\\\[((?:\\[^\]]|[^\\])+?)\\\]/gm

/** Brackets may also be written with a backslash only to be brackets: `\(see below\)`, `\[1\]`. */
function readsAsMath(tex: string): boolean {
  return /\\[A-Za-z]|[\^=<>+]|(?:^|[^A-Za-z0-9])[A-Za-z]_[A-Za-z0-9{]|^[A-Za-z]$|\b[A-Za-z]\(|\b[A-Za-z]\s*[-*]\s*[A-Za-z0-9]\b/.test(tex)
}

export function texMarks(text: string): string {
  if (!text.includes('\\(') && !text.includes('\\[')) return text
  return text.replace(PARTS, (all: string, _fence: unknown, _span: unknown, inline: string | undefined, block: string | undefined, at: number) => {
    const tex = (inline ?? block)?.trim()
    if (!tex || tex.includes('$') || !readsAsMath(tex)) return all
    const before = text.slice(text.lastIndexOf('\n', at - 1) + 1, at)
    // Indented this far with no list to be inside of, it is a code block.
    if (/^(?: {4}|\t)/.test(before) && !/^ *(?:[-*+]|\d+[.)]) /m.test(text)) return all
    const after = /^[^\n]*/.exec(text.slice(at + all.length))![0]
    // Alone on its lines: a formula of its own, kept in the list item or quote it is in.
    if (block !== undefined && /^[ \t>]*$/.test(before) && !after.trim()) return `$$\n${before}${tex}\n${before}$$`
    return tex.includes('\n') ? all : `$$${tex}$$`
  })
}
