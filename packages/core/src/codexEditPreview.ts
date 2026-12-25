import { isRecord, str } from './records.ts'

type Preview = { summary: string; detail: string; file?: string }
const LIMIT = 4000

/** Updates arrive as unified diffs. Additions and removals carry the whole file, unmarked. */
function preview(changes: unknown): Preview | undefined {
  if (!Array.isArray(changes) || !changes.length) return
  let file: string | undefined
  let detail = ''
  for (const change of changes) {
    if (!isRecord(change) || !isRecord(change.kind)) return
    const path = str(change.path)
    const diff = str(change.diff)
    const kind = str(change.kind.type)
    if (!path || path.length > LIMIT || diff === undefined || (kind !== 'update' && kind !== 'add' && kind !== 'delete')) return
    const move = str(change.kind.move_path) ?? str(change.kind.movePath)
    if (move && move.length > LIMIT) return
    if (kind === 'update' && !diff && !move) return
    if (changes.length === 1 && !move) file = path
    const lines = diff.slice(0, LIMIT).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
    if (kind === 'update' && diff.length <= LIMIT && /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@$/.test(lines[0]!)
        && !lines.some((line, i) => i > 0 && line.startsWith('@@ '))) lines.shift()
    const body = kind === 'update'
      ? lines.map((line) => line.replace(/^([+-])/, '$1 ')).join('\n')
      : lines.map((line) => (kind === 'add' ? '+ ' : '- ') + line).join('\n')
    const heading = move ? path + ' → ' + move : path
    const mark = kind === 'add' ? '+++ ' : kind === 'delete' ? '--- ' : ''
    if (detail) detail += '\n\n'
    if (!file || mark) detail += mark + heading + '\n'
    detail += body
    if (detail.length > LIMIT || diff.length > LIMIT) {
      detail = detail.slice(0, LIMIT - 2) + '\n…'
      break
    }
  }
  return { summary: file ?? 'File changes', ...(file ? { file } : {}), detail }
}

/** One app-server stream. A file change and its request can be separated by work in other threads. */
export class CodexEditPreviews {
  private readonly edits = new Map<string, Preview>()

  clear(): void {
    this.edits.clear()
  }

  read(method: string, params: Record<string, unknown>): Preview | undefined {
    const thread = str(params.threadId)
    const turn = str(params.turnId) ?? (isRecord(params.turn) ? str(params.turn.id) : undefined)
    if (!thread || !turn) return
    if (method === 'turn/completed') {
      const prefix = JSON.stringify([thread, turn]) + ':'
      for (const key of this.edits.keys()) if (key.startsWith(prefix)) this.edits.delete(key)
      return
    }
    const lifecycle = method === 'item/started' || method === 'item/completed'
    const item = lifecycle && isRecord(params.item) ? params.item : undefined
    const id = lifecycle ? str(item?.id) : str(params.itemId)
    if (!id || id.length + thread.length + turn.length > 1024) return
    const key = JSON.stringify([thread, turn]) + ':' + id
    if (method === 'item/fileChange/requestApproval') return this.edits.get(key)
    this.edits.delete(key)
    if (method === 'item/completed' || (method === 'item/started' && item?.type !== 'fileChange')) return
    const shown = preview(item ? item.changes : params.changes)
    if (!shown) return
    if (this.edits.size >= 16) this.edits.delete(this.edits.keys().next().value!)
    this.edits.set(key, shown)
  }
}
