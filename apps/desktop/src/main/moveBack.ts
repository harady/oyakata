// A conversation comes back from another machine: what was got ready for it there (moveOut.ts) is
// fetched into a folder of the app's here, over the connection the folder worker answers on.

import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { FAR_FILE_MAX_BYTES } from '../shared/api'
import type { OutFile, OutName, Packed } from './moveOut'

/** Reads a piece there from a place on, in base64. */
export type ReadPiece = (name: OutName, at: number) => Promise<string>

async function fetchFile(name: OutName, { bytes, sha256 }: OutFile, path: string, read: ReadPiece): Promise<string> {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > FAR_FILE_MAX_BYTES) throw new Error('What is to be fetched is larger than 100 MB.')
  const file = await open(path, 'wx', 0o600)
  const hash = createHash('sha256')
  try {
    for (let at = 0; at < bytes; ) {
      const piece = Buffer.from(await read(name, at), 'base64')
      if (!piece.length || at + piece.length > bytes) throw new Error('What came from that machine is not what it said.')
      hash.update(piece)
      await file.writeFile(piece)
      at += piece.length
    }
  } finally {
    await file.close()
  }
  if (hash.digest('hex') !== sha256) throw new Error('What came from that machine is not what it said.')
  return path
}

/** Fetches it all into `folder`, which is empty and the app's own; each is looked at against what was said of it. */
export async function fetchPacked(packed: Pick<Packed, 'record' | 'bundle'>, folder: string, read: ReadPiece): Promise<{ record: string; bundle: string | null }> {
  // One after the other: they share a connection, and one that fails ends it.
  const record = await fetchFile('record', packed.record, join(folder, 'conversation.jsonl'), read)
  const bundle = packed.bundle && await fetchFile('bundle', packed.bundle, join(folder, 'move.bundle'), read)
  return { record, bundle }
}
