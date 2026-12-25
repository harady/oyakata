// Takes one turn's recorded changes out of files again: a Git-style diff applied backwards, leaving
// every other line. Nothing is guessed. A file that is as the turn left it goes back exactly; one changed
// since only when each place the turn changed is found whole, and once.

/** What the diff says of one file. Lines keep their ends, so one without a line end is told apart. */
export interface PatchedFile {
  /** Where it is after the turn, and where it was before; null when it is not there. */
  path: string | null
  oldPath: string | null
  /** Git's names for its content after and before, when said whole. */
  id?: string
  oldId?: string
  /** The rights of a file the turn deleted. */
  executable?: boolean
  hunks: { start: number; now: string[]; before: string[] }[]
}

/** A path as a diff's header names it: quoted by Git when it has special characters, and with `a/` or `b/` before it. */
export function diffPath(raw: string | undefined, prefixed = true): string | undefined {
  if (!raw) return undefined
  const path = raw.replace(/\r$/, '').split('\t', 1)[0]!
  if (path === '/dev/null') return undefined
  const unprefix = (name: string) => prefixed ? name.replace(/^[ab]\//, '') : name
  if (!path.startsWith('"') || !path.endsWith('"')) return unprefix(path)
  // Git quotes special characters and may encode UTF-8 bytes as octal escapes.
  const quoted = path.slice(1, -1).replace(/\\["\\]|(?:\\[0-7]{3})+/g, (escaped) => escaped.length === 2
    ? escaped[1]!
    : new TextDecoder().decode(Uint8Array.from(escaped.slice(1).split('\\'), (byte) => Number.parseInt(byte, 8))))
  return unprefix(quoted)
}

const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** The path a part's first line has twice, unless it has two. */
function pathTwice(header: string): string | undefined {
  const names = header.replace(/^diff --git /, '').replace(/\r?\n?$/, '')
  const middle = Math.floor(names.length / 2)
  const path = names[middle] === ' ' ? diffPath(names.slice(middle + 1)) : undefined
  return path !== undefined && path === diffPath(names.slice(0, middle)) ? path : undefined
}

/** One file's part of the diff; null when it says something that cannot be taken back from it (a binary file, rights, a copy). */
function patchedFile(section: string): PatchedFile | null {
  const all = lines(section)
  const first = all.findIndex((line) => line.startsWith('@@ '))
  const headers = (first < 0 ? all : all.slice(0, first)).map((line) => line.replace(/\r?\n$/, ''))
  const after = (start: string) => headers.find((line) => line.startsWith(start))?.slice(start.length)
  if (headers.some((line) => /^(old mode|new mode|copy from|GIT binary patch|Binary files) ?/.test(line))) return null
  const from = diffPath(after('rename from '), false)
  const to = diffPath(after('rename to '), false)
  const oldName = after('--- ')
  const newName = after('+++ ')
  if (first >= 0 && (oldName === undefined || newName === undefined)) return null
  // An empty file made or deleted has neither of the two; which one it is stands in the first line, twice.
  const made = after('new file mode ')
  const deleted = after('deleted file mode ')
  const both = pathTwice(headers[0]!)
  const path = deleted ? null : to ?? diffPath(newName) ?? both
  const oldPath = made ? null : from ?? diffPath(oldName) ?? both
  if (path === undefined || oldPath === undefined || (path === null && oldPath === null) || (!from && path && oldPath && path !== oldPath)) return null
  // A link, or a repository in it.
  if ([made, deleted, after('index ')?.split(' ')[1]].some((mode) => mode && !/^100(644|755)$/.test(mode))) return null
  const hunks: PatchedFile['hunks'] = []
  for (let i = first; i >= 0 && i < all.length;) {
    const at = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(all[i++]!)
    if (!at) return null
    let old = at[1] === undefined ? 1 : Number(at[1])
    let fresh = at[3] === undefined ? 1 : Number(at[3])
    const hunk = { start: Number(at[2]), now: [] as string[], before: [] as string[] }
    let last: string[][] = []
    while (i < all.length && (old > 0 || fresh > 0 || all[i]!.startsWith('\\'))) {
      const line = all[i++]!
      const text = line.slice(1)
      if (line[0] === '\\') {
        for (const side of last) side.push(side.pop()!.replace(/\n$/, ''))
        continue
      }
      if (line[0] === ' ') last = [hunk.now, hunk.before]
      else if (line[0] === '+') last = [hunk.now]
      else if (line[0] === '-') last = [hunk.before]
      else return null
      for (const side of last) side.push(text)
      if (line[0] !== '+') old--
      if (line[0] !== '-') fresh--
    }
    if (old || fresh) return null
    hunks.push(hunk)
  }
  const ids = /^([0-9a-f]{40}|[0-9a-f]{64})\.\.([0-9a-f]{40}|[0-9a-f]{64})\b/.exec(after('index ') ?? '')
  return { path, oldPath, hunks, ...(ids ? { oldId: ids[1]!, id: ids[2]! } : {}), ...(deleted === '100755' ? { executable: true } : {}) }
}

/** The files of a turn's diff; `unknown` names the parts that cannot be taken back. */
export function patchedFiles(diff: string): { files: PatchedFile[]; unknown: string[] } {
  const files: PatchedFile[] = []
  const unknown: string[] = []
  const seen = new Set<string>()
  for (const section of diff.split(/(?=^diff --git )/m)) {
    if (!section.trim()) continue
    const file = section.startsWith('diff --git ') ? patchedFile(section) : null
    const paths = file ? [...new Set([file.path, file.oldPath])].filter((path) => path !== null) : []
    // One named twice would be read as it is, not as the first part leaves it.
    if (!file || paths.some((path) => seen.has(path))) {
      const header = section.split('\n', 1)[0]!
      unknown.push(pathTwice(header) ?? header.replace(/^diff --git /, ''))
    }
    else files.push(file)
    for (const path of paths) seen.add(path)
  }
  return { files, unknown }
}

/** The text before the turn, from the text now; null when the turn's changes are not found in it as they were made. `asLeft`: it is just as the turn left it. */
export function textBefore(file: PatchedFile, text: string, asLeft: boolean): string | null {
  const now = lines(text)
  const matches = (at: number, part: readonly string[]) => at >= 0 && at + part.length <= now.length && part.every((line, i) => now[at + i] === line)
  const found: number[] = []
  for (const { start, now: part } of file.hunks) {
    let at: number
    // With no lines of its own to look for, only its number says where it was.
    if (asLeft) at = part.length ? start - 1 : start
    else {
      if (!part.length) return null
      const places: number[] = []
      for (let i = 0; i + part.length <= now.length && places.length < 2; i++) if (matches(i, part)) places.push(i)
      if (places.length !== 1) return null
      at = places[0]!
    }
    const last = found.length ? found.at(-1)! + file.hunks[found.length - 1]!.now.length : 0
    if (!matches(at, part) || at < last) return null
    found.push(at)
  }
  for (let i = found.length - 1; i >= 0; i--) now.splice(found[i]!, file.hunks[i]!.now.length, ...file.hunks[i]!.before)
  // A line put back after one with no line end would run on from it.
  return now.slice(0, -1).every((line) => line.endsWith('\n')) ? now.join('') : null
}
