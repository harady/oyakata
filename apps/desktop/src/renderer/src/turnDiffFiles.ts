import { parseUnifiedDiff, type BranchFile, type RecordedPatch } from '@oyakata/core'

const MAX_FILES = 200

/** A Git-quoted path, for display only. */
function filePath(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const path = raw.replace(/\r$/, '').split('\t', 1)[0]!
  if (path === '/dev/null') return undefined
  if (!path.startsWith('"') || !path.endsWith('"')) return path.replace(/^[ab]\//, '')
  // Git quotes special characters and may encode UTF-8 bytes as octal escapes.
  const quoted = path.slice(1, -1).replace(/\\["\\]|(?:\\[0-7]{3})+/g, (escaped) => escaped.length === 2
    ? escaped[1]!
    : new TextDecoder().decode(Uint8Array.from(escaped.slice(1).split('\\'), (byte) => Number.parseInt(byte, 8))))
  return quoted.replace(/^[ab]\//, '')
}

/** A mode-only diff has equal paths and no --- or +++ headers. Spaces may be unquoted. */
function modePath(headers: readonly string[]): string | undefined {
  if (!headers.some(line => /^old mode [0-7]{6}\r?$/.test(line)) ||
      !headers.some(line => /^new mode [0-7]{6}\r?$/.test(line)) ||
      !headers[0]?.startsWith('diff --git ')) return undefined
  const names = headers[0].slice('diff --git '.length).replace(/\r$/, '')
  const middle = Math.floor(names.length / 2)
  if (names[middle] !== ' ') return undefined
  const left = filePath(names.slice(0, middle))
  const right = filePath(names.slice(middle + 1))
  return left === right ? right : undefined
}

/** The file list and patches from the snapshot the agent recorded for one turn. */
export function turnDiffFiles(diff: string): {
  files: BranchFile[]
  patches: Map<string, RecordedPatch | null>
  modeOnly: Set<string>
  more: boolean
} {
  const chunks = diff.split(/(?=^diff --git )/m).filter((section) => section.trim())
  const files: BranchFile[] = []
  const patches = new Map<string, RecordedPatch | null>()
  const modeOnly = new Set<string>()
  let more = chunks.length > MAX_FILES
  for (const section of chunks.slice(0, MAX_FILES)) {
    const firstHunk = section.search(/^@@ /m)
    const headers = (firstHunk < 0 ? section : section.slice(0, firstHunk)).split('\n')
    const before = filePath(headers.find((line) => line.startsWith('--- '))?.slice(4))
    const after = filePath(headers.find((line) => line.startsWith('+++ '))?.slice(4))
    const changedMode = !before && !after ? modePath(headers) : undefined
    const path = after || before || changedMode
    if (!path || patches.has(path)) {
      more = true
      continue
    }
    const patch = parseUnifiedDiff(section)
    files.push({ path, added: patch?.added ?? 0, removed: patch?.removed ?? 0,
      ...(before && after && before !== after ? { oldPath: before } : {}) })
    patches.set(path, patch)
    if (changedMode) modeOnly.add(path)
  }
  return { files, patches, modeOnly, more }
}
