/** A file right in a folder of the home folder, such as `.claude`, as `~/.claude/settings.json`; any other path as it is. */
export function fromHome(file: string, home: string, folder: string): string {
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/$/, '')
  const path = norm(file)
  const start = `${norm(home)}/${folder}/`
  // Only Windows writes a drive letter, and there the case does not count.
  const same = /^[a-z]:/i.test(start) ? path.toLowerCase().startsWith(start.toLowerCase()) : path.startsWith(start)
  return same && !path.slice(start.length).includes('/') ? `~/${folder}/${path.slice(start.length)}` : file
}
