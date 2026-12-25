// The shell line that looks for programs, and how its answer is read.
//
// An editor can put its own `copilot` on PATH, in a folder named `copilot-shim`: it only passes on
// to GitHub Copilot CLI, and says it was not found when there is none. Such a name is marked, so
// that it counts only once the program behind it has answered.

export interface LookedUp {
  name: string
  /** What was found is an editor's launcher, which may have no program behind it. */
  shim: boolean
}

/**
 * Looks for all of the names in one shell. The names are plain program names (checked by the caller).
 *
 * PowerShell goes through every module installed for a name it does not find, which took 4 to 6 s of a
 * processor for two dozen agents, each time the app opened. An agent is a program, or what the
 * person's profile defines: modules are not looked in. So nothing here may need a module either
 * (Select-Object does), nor ask for the first of none: with strict mode in the profile that is an
 * error, and the name before would count again.
 */
export function lookupLine(names: readonly string[], platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? `$PSModuleAutoLoadingPreference = 'None'; @(${names.map((n) => `'${n}'`).join(',')}) | ForEach-Object { $c = $null; foreach ($one in @(Get-Command $_ -ErrorAction SilentlyContinue)) { $c = $one; break }; if ($c) { "found:$_"; if ($c.Source -match '[\\\\/]copilot-shim[\\\\/]') { "shim:$_" } } }`
    : `for c in ${names.join(' ')}; do p=$(command -v "$c" 2>/dev/null) || continue; echo "found:$c"; case "$p" in */copilot-shim/*) echo "shim:$c";; esac; done`
}

export function readLookup(output: string, names: readonly string[]): LookedUp[] {
  const lines = new Set(output.split(/\r?\n/))
  return names.filter((name) => lines.has(`found:${name}`)).map((name) => ({ name, shim: lines.has(`shim:${name}`) }))
}
