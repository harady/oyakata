import { isRecord, str } from './records.ts'

type Preview = { summary: string; detail: string; file?: string; omitted: number }
export const DETAIL_LIMIT = 4000

/** Updates arrive as unified diffs. Additions and removals carry the whole file, unmarked. */
function preview(changes: unknown): Preview | undefined {
  if (!Array.isArray(changes) || !changes.length) return
  let file: string | undefined
  let detail = ''
  let length = 0
  let paths = ''
  let listed = 0
  // Retain a bounded prefix but count the full formatted text, including any later files.
  const append = (text: string) => {
    length += text.length
    if (detail.length < DETAIL_LIMIT) detail += text.slice(0, DETAIL_LIMIT - detail.length)
  }
  for (const change of changes) {
    if (!isRecord(change) || !isRecord(change.kind)) return
    const path = str(change.path)
    const diff = str(change.diff)
    const kind = str(change.kind.type)
    if (!path || path.length > DETAIL_LIMIT || diff === undefined || (kind !== 'update' && kind !== 'add' && kind !== 'delete')) return
    const move = str(change.kind.move_path) ?? str(change.kind.movePath)
    if (move && move.length > DETAIL_LIMIT) return
    if (kind === 'update' && !diff && !move) return
    if (changes.length === 1 && !move) file = path
    const heading = move ? path + ' → ' + move : path
    if (changes.length > 1 && paths.length + heading.length <= 1000) {
      paths += (paths ? ', ' : '') + heading
      listed++
    }
    const mark = kind === 'add' ? '+++ ' : kind === 'delete' ? '--- ' : ''
    if (length) append('\n\n')
    if (!file || mark) append(mark + heading + '\n')
    let body = diff.replace(/\r\n/g, '\n').replace(/\n$/, '')
    if (kind === 'update' && !body.includes('\n@@ ')) body = body.replace(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@\n/, '')
    for (let start = 0; start <= body.length;) {
      const end = body.indexOf('\n', start)
      const line = body.slice(start, end < 0 ? body.length : end)
      if (start) append('\n')
      if (kind === 'update') append(line.replace(/^([+-])/, '$1 '))
      else append((kind === 'add' ? '+ ' : '- ') + line)
      if (end < 0) break
      start = end + 1
    }
  }
  if (changes.length > 1 && listed < changes.length) paths += ' … (+' + (changes.length - listed) + ')'
  return { summary: file ?? (paths || 'File changes'), ...(file ? { file } : {}), detail, omitted: length - detail.length }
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
