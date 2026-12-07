import { parseUnifiedDiff, type BranchFile, type RecordedPatch } from '@oyakata/core'

const MAX_FILES = 200

export type TurnDiffOperation = 'File added' | 'File deleted' | 'File renamed' | 'File copied' | 'File mode changed'

/** A Git-quoted path, for display only. */
function filePath(raw: string | undefined, prefixed = true): string | undefined {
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

/** A one-path Git header repeats the same path. Spaces may be unquoted. */
function unchangedPath(header: string | undefined): string | undefined {
  if (!header?.startsWith('diff --git ')) return undefined
  const names = header.slice('diff --git '.length).replace(/\r$/, '')
  const middle = Math.floor(names.length / 2)
  if (names[middle] !== ' ') return undefined
  const left = filePath(names.slice(0, middle))
  const right = filePath(names.slice(middle + 1))
  return left === right ? right : undefined
}

/** The extended headers describe changes even when Git emits no text hunks. */
function headerChange(headers: readonly string[]): { path: string; oldPath?: string; operation: TurnDiffOperation } | undefined {
  for (const [prefix, operation] of [['rename', 'File renamed'], ['copy', 'File copied']] as const) {
    const from = prefix + ' from '
    const to = prefix + ' to '
    const oldPath = filePath(headers.find(line => line.startsWith(from))?.slice(from.length), false)
    const path = filePath(headers.find(line => line.startsWith(to))?.slice(to.length), false)
    if (oldPath && path) return { path, oldPath, operation }
  }
  const path = unchangedPath(headers[0])
  if (!path) return undefined
  if (headers.some(line => /^new file mode [0-7]{6}\r?$/.test(line))) return { path, operation: 'File added' }
  if (headers.some(line => /^deleted file mode [0-7]{6}\r?$/.test(line))) return { path, operation: 'File deleted' }
  if (headers.some(line => /^old mode [0-7]{6}\r?$/.test(line)) &&
      headers.some(line => /^new mode [0-7]{6}\r?$/.test(line))) return { path, operation: 'File mode changed' }
}

/** The file list and patches from the snapshot the agent recorded for one turn. */
export function turnDiffFiles(diff: string): {
  files: BranchFile[]
  patches: Map<string, RecordedPatch | null>
  operations: Map<string, TurnDiffOperation>
  more: boolean
} {
  const chunks = diff.split(/(?=^diff --git )/m).filter((section) => section.trim())
  const files: BranchFile[] = []
  const patches = new Map<string, RecordedPatch | null>()
  const operations = new Map<string, TurnDiffOperation>()
  let more = chunks.length > MAX_FILES
  for (const section of chunks.slice(0, MAX_FILES)) {
    const firstHunk = section.search(/^@@ /m)
    const headers = (firstHunk < 0 ? section : section.slice(0, firstHunk)).split('\n')
    const before = filePath(headers.find((line) => line.startsWith('--- '))?.slice(4))
    const after = filePath(headers.find((line) => line.startsWith('+++ '))?.slice(4))
    const patch = parseUnifiedDiff(section)
    const metadata = patch ? undefined : headerChange(headers)
    const path = after || before || metadata?.path
    if (!path || patches.has(path)) {
      more = true
      continue
    }
    const oldPath = metadata?.oldPath ?? (before && after && before !== after ? before : undefined)
    // An added file with no lines is already said so by its operation.
    const created = !!patch && headers.some((line) => /^new file mode [0-7]{6}\r?$/.test(line))
    files.push({ path, added: patch?.added ?? 0, removed: patch?.removed ?? 0, ...(oldPath ? { oldPath } : {}), ...(created ? { created: true as const } : {}) })
    patches.set(path, patch)
    if (metadata) operations.set(path, metadata.operation)
  }
  return { files, patches, operations, more }
}
