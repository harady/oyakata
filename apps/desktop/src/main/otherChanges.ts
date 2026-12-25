// What others changed in the files a Claude Code chat's code would be put back in (see otherChanges.ts
// in core): read from the conversation's own record and the files as they are now, on this computer.

import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { OtherChangesReader, type OtherChanges } from '@oyakata/core'

/** Larger files are left without a count, as is a whole conversation this large: the menu waits for it. */
const FILE_BYTES = 4 * 1024 * 1024
const RECORD_BYTES = 300 * 1024 * 1024

/** By path, for those that others changed; none named when it cannot be told. */
export async function otherChangesIn(record: string | null, messageId: string, paths: readonly string[]): Promise<Record<string, OtherChanges>> {
  const found: Record<string, OtherChanges> = {}
  if (!record || !messageId) return found
  try {
    if ((await stat(record)).size > RECORD_BYTES) return found
    const reader = new OtherChangesReader(messageId)
    for await (const line of createInterface({ input: createReadStream(record, 'utf8'), crlfDelay: Infinity })) reader.line(line)
    for (const path of paths) {
      if (!isAbsolute(path)) continue
      const about = await stat(path).catch(() => null)
      if (!about?.isFile() || about.size > FILE_BYTES) continue
      const others = reader.of(path, await readFile(path, 'utf8'))
      if (others) found[path] = others
    }
  } catch {
    // What was found so far is true all the same.
  }
  return found
}
