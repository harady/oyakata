import { open } from 'node:fs/promises'

/** Reads a regular file using no more than the limit and one byte to detect growth. */
export async function readBoundedFile(path: string, maxBytes: number): Promise<Buffer | null> {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes) return null

    const data = Buffer.alloc(info.size + 1)
    let size = 0
    while (size < data.length) {
      const { bytesRead } = await file.read(data, size, data.length - size, size)
      if (bytesRead === 0) break
      size += bytesRead
    }
    return size === info.size ? data.subarray(0, size) : null
  } finally {
    await file.close()
  }
}
