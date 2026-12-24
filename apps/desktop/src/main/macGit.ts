// macOS has a program at /usr/bin/git even where Git was never installed. Run, it finds no developer
// tools, and macOS opens a window that offers to install them. The app reads Git for its own views,
// which nobody asked for with a click, so there it leaves that program alone.

import { existsSync } from 'node:fs'

/** Where macOS looks for the developer tools: the place chosen, Xcode's, and the command line tools'. */
const TOOLS = ['/var/db/xcode_select_link', '/Applications/Xcode.app/Contents/Developer', '/Library/Developer/CommandLineTools/usr/bin/git']

/** Whether the `git` that would run is the one of macOS that only offers to install the tools. */
export function gitOnlyOffersTools(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): boolean {
  if (platform !== 'darwin' || env.DEVELOPER_DIR || TOOLS.some(exists)) return false
  const folder = env.PATH?.split(':').find((dir) => dir && exists(`${dir.replace(/\/+$/, '')}/git`))
  return folder?.replace(/\/+$/, '') === '/usr/bin'
}
