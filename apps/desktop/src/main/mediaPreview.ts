import { randomUUID } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { protocol, type IpcMain, type WebContents } from 'electron'
import { isNetworkPath } from '@oyakata/core'
import { mediaType } from '../shared/mediaType'
import { realPlace } from './drivePath'
import { sessionPath } from './pathChecks'

export const MEDIA_SCHEME = 'oyakata-media'

/** Chromium requests one byte range at a time, including open-ended and suffix ranges. */
function byteRange(range: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start <= end ? { start, end } : null
}

/** Only the local file selected in the app gets an address. Closing the player revokes it. */
export function registerMediaPreview(ipc: IpcMain): void {
  const active = new Map<string, { owner: WebContents; file: string; type: string; release: () => void }>()
  ipc.handle('media:open', async ({ sender }, path: unknown, cwd: unknown) => {
    const full = sessionPath(path, cwd)
    if (!full || !isAbsolute(full)) return null
    const type = mediaType(full)
    if (!type) return null
    const file = await realPlace(full).catch(() => null)
    if (!file || isNetworkPath(file) || mediaType(file) !== type) return null
    if (!(await stat(file).catch(() => null))?.isFile() || sender.isDestroyed()) return null
    const url = `${MEDIA_SCHEME}://player/${randomUUID()}`
    const release = () => {
      active.delete(url)
      sender.removeListener('destroyed', release)
      sender.removeListener('did-navigate', release)
    }
    active.set(url, { owner: sender, file, type, release })
    sender.once('destroyed', release)
    sender.once('did-navigate', release)
    return url
  })
  ipc.on('media:close', ({ sender }, url: string) => {
    const grant = active.get(url)
    if (grant?.owner === sender) grant.release()
  })
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const grant = active.get(request.url)
    if (!grant || request.method !== 'GET') return new Response(null, { status: 404 })
    try {
      if (await realPlace(grant.file) !== grant.file) return new Response(null, { status: 404 })
      const file = await open(grant.file, 'r')
      let streaming = false
      try {
        const info = await file.stat()
        if (!info.isFile()) return new Response(null, { status: 404 })
        const size = info.size
        const range = request.headers.get('range')
        const part = range === null ? null : byteRange(range, size)
        if (range !== null && !part) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        const headers = new Headers({
          'Content-Type': grant.type, 'Content-Length': String(part ? part.end - part.start + 1 : size),
          'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
          // The page reads a paused frame of a video it played (to mark it); the address is made for that one file and lives only while it is shown.
          'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        })
        if (part) headers.set('Content-Range', `bytes ${part.start}-${part.end}/${size}`)
        const stream = file.createReadStream({ ...part, signal: request.signal })
        const body = Readable.toWeb(stream, { strategy: {
          highWaterMark: stream.readableHighWaterMark, size: (chunk: Buffer) => chunk.byteLength,
        } }) as ReadableStream<Uint8Array>
        streaming = true // The stream now owns the file until EOF or cancellation.
        return new Response(body, { status: part ? 206 : 200, headers })
      } finally {
        if (!streaming) await file.close()
      }
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
