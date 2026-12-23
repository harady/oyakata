import { realpath } from 'node:fs/promises'
import { isAbsolute, join, parse, relative, sep } from 'node:path'
import { isDrivePath, isNetworkPath } from '@oyakata/core'

/**
 * A place found from `given` (by git, or by following links), named by the drive it was reached
 * from. Windows names what is on a network drive by its share (`Y:\app` is `\\server\share\app`),
 * and the app looks at no path of another computer (see isNetworkPath): a project on such a drive
 * would be left out of everything that asks where a folder really is. The user connected the drive,
 * so its own share is as good as a local folder. A link from it, or from a local folder, to any
 * other share keeps that share's name, and stays refused.
 */
export async function onItsDrive(given: string, found: string, real: (path: string) => Promise<string> = realpath): Promise<string> {
  if (!isNetworkPath(found) || !isDrivePath(given)) return found
  const drive = parse(given).root
  const share = await real(drive).catch(() => null)
  if (!share || !isNetworkPath(share)) return found
  const inside = relative(share, found)
  return inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside) ? found : join(drive, inside)
}

/** The real path of a file or folder, as `realpath` gives it, with a network drive's own named by the drive. */
export async function realPlace(path: string): Promise<string> {
  return onItsDrive(path, await realpath(path))
}
