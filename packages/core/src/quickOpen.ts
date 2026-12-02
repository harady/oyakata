// Finding a file of a session's folder by a few letters of it (Ctrl+P): the letters in order,
// anywhere in its path, the ones in its own name counting most. Words split by spaces must each
// be found, so "comp pick" finds src/composer/picker.ts.

/** How well one word matches a path: lower is better, null when it is not found. */
function scoreWord(path: string, base: string, word: string): number | null {
  if (base.startsWith(word)) return 0
  if (base.includes(word)) return 1
  if (path.includes(word)) return 2
  // The letters in order, anywhere: fewer gaps and more of them in the file's own name are better.
  let at = 0
  let gaps = 0
  let inBase = 0
  const baseFrom = path.length - base.length
  for (const ch of word) {
    const found = path.indexOf(ch, at)
    if (found < 0) return null
    if (found !== at) gaps++
    if (found >= baseFrom) inBase++
    at = found + 1
  }
  return 3 + gaps - inBase / word.length
}

function searchablePath(text: string): string {
  return text.toLowerCase().normalize('NFC').replace(/\\/g, '/')
}

/**
 * The files matching what was typed, best first, as paths relative to the folder. With nothing
 * typed: the files opened lately (`recent`, latest first), then the rest by path.
 */
export function quickOpenFiles(paths: readonly string[], query: string, recent: readonly string[] = [], limit = 50): string[] {
  const words = searchablePath(query).split(/\s+/).filter(Boolean)
  const lately = new Map(recent.map((p, i) => [p, i]))
  if (!words.length) {
    const known = new Set(paths)
    const first = recent.filter((p) => known.has(p))
    const rest = paths.filter((p) => !lately.has(p)).sort((a, b) => a.localeCompare(b))
    return [...first, ...rest].slice(0, limit)
  }
  const found: Array<{ path: string; score: number }> = []
  for (const path of paths) {
    const p = searchablePath(path)
    const base = p.slice(p.lastIndexOf('/') + 1)
    let score = 0
    for (const word of words) {
      const s = scoreWord(p, base, word)
      if (s === null) {
        score = -1
        break
      }
      score += s
    }
    if (score < 0) continue
    // Opened lately: a little ahead of an equal match.
    if (lately.has(path)) score -= 0.5
    found.push({ path, score })
  }
  return found
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((f) => f.path)
}
