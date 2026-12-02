import { parseUnifiedDiff, type BranchFile, type RecordedPatch } from '@oyakata/core'

const MAX_FILES = 200

/** A path in a unified diff's old or new file header, for display only. */
function filePath(header: string | undefined): string | undefined {
  if (!header) return undefined
  const path = header.slice(4).replace(/\r$/, '').split('\t', 1)[0]!
  if (path === '/dev/null') return undefined
  if (!path.startsWith('"') || !path.endsWith('"')) return path.replace(/^[ab]\//, '')
  // Git quotes special characters and may encode UTF-8 bytes as octal escapes.
  const quoted = path.slice(1, -1).replace(/\\["\\]|(?:\\[0-7]{3})+/g, (escaped) => escaped.length === 2
    ? escaped[1]!
    : new TextDecoder().decode(Uint8Array.from(escaped.slice(1).split('\\'), (byte) => Number.parseInt(byte, 8))))
  return quoted.replace(/^[ab]\//, '')
}

/** The file list and patches from the snapshot the agent recorded for one turn. */
export function turnDiffFiles(diff: string): {
  files: BranchFile[]
  patches: Map<string, RecordedPatch | null>
  more: boolean
} {
  const chunks = diff.split(/(?=^diff --git )/m).filter((section) => section.trim())
  const files: BranchFile[] = []
  const patches = new Map<string, RecordedPatch | null>()
  let more = chunks.length > MAX_FILES
  for (const section of chunks.slice(0, MAX_FILES)) {
    const firstHunk = section.search(/^@@ /m)
    const headers = (firstHunk < 0 ? section : section.slice(0, firstHunk)).split('\n')
    const before = filePath(headers.find((line) => line.startsWith('--- ')))
    const after = filePath(headers.find((line) => line.startsWith('+++ ')))
    const path = after || before
    if (!path || patches.has(path)) {
      more = true
      continue
    }
    const patch = parseUnifiedDiff(section)
    files.push({ path, added: patch?.added ?? 0, removed: patch?.removed ?? 0,
      ...(before && after && before !== after ? { oldPath: before } : {}) })
    patches.set(path, patch)
  }
  return { files, patches, more }
}
