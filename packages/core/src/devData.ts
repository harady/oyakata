/**
 * The data folder name of a development build. Only one Oyakata runs per data
 * folder, so a build from each checkout gets its own: two worktrees can run
 * `pnpm dev` side by side, and each window shows its own checkout's code.
 *
 * `appPath` is the desktop app's folder, `<checkout>/apps/desktop`. The name
 * carries the checkout's folder and the one above it, which tells worktrees
 * apart whether the code sits at the checkout's top or one folder down.
 */
export function devDataFolderName(appPath: string): string {
  const parts = appPath.split(/[\\/]+/).filter((part) => part !== '')
  if (parts.length >= 2 && parts[parts.length - 2] === 'apps' && parts[parts.length - 1] === 'desktop') parts.splice(-2)
  const label = parts
    .slice(-2)
    .filter((part) => !/^[A-Za-z]:$/.test(part))
    .join('-')
    .replace(/[^\w.-]+/g, '_')
  return label ? `Oyakata Dev (${label})` : 'Oyakata Dev'
}
