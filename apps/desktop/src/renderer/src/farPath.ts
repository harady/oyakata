// The folders above and in one on another machine, for the panel that picks a folder there. A path
// is as that machine's helper tells it, with `/` between folders: `/home/me`, or `C:/Users/me` on
// Windows, whose drives are listed at `/`.

const DRIVE = /^[a-z]:\/?$/i
/** A folder shared on a Windows network: nothing above it can be listed. */
const SHARE = /^\/\/[^/]+(?:\/[^/]*)?\/?$/

/** The folder above this one; null at the top. */
export function folderAbove(path: string): string | null {
  if (path === '/' || SHARE.test(path)) return null
  if (DRIVE.test(path)) return '/'
  const above = path.replace(/\/+[^/]+\/*$/, '')
  return above === '' ? '/' : DRIVE.test(above) ? `${above}/` : above
}

/** A folder in this one, by its name. `drives`: what is listed are a Windows machine's drives. */
export function folderIn(path: string, name: string, drives = false): string {
  return drives ? `${name}/` : `${path.replace(/\/$/, '')}/${name}`
}
