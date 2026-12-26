// The folders Codex may keep its trust in a folder under. It looks up the folder a chat works in and
// the main folder of its repository, by the way it was named or by where it really is.

import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { realPlace } from './drivePath'
import { commonGitDir, madeFrom } from './worktrees'

/** The folder of the checkout `folder` is in: the nearest with a `.git`. */
async function checkoutAround(folder: string): Promise<string | null> {
  for (let at = folder; ; at = dirname(at)) {
    if (await lstat(join(at, '.git')).catch(() => null)) return at
    if (dirname(at) === at) return null
  }
}

/** `folder`, the main folder of the repository it is a checkout of, and where each really is; null when one of them cannot be told. */
export async function trustRecordPlaces(folder: string): Promise<string[] | null> {
  try {
    const places = new Set([folder])
    const origin = madeFrom(folder)
    if (origin) places.add(origin)
    for (const at of new Set([folder, await realPlace(folder)])) {
      const checkout = await checkoutAround(at)
      if (!checkout) continue
      const common = await commonGitDir(checkout)
      if (!common) return null
      places.add(checkout).add(dirname(common))
    }
    for (const place of [...places]) places.add(await realPlace(place))
    return [...places]
  } catch {
    return null
  }
}
