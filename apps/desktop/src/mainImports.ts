// For tests of main-process modules as they are written: their imports leave out `.ts` (the build
// adds it), and some name modules only the running app has, which a test stands in for.

import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

/**
 * Stand-ins for what the modules `files` of src/main import there, but for those in `real`: nothing
 * is done by what they name. `besides` is one of them, with some of its names made as told.
 */
export function idleImports(files: string[], real: string[]): { idle: Record<string, string>; besides: (from: string, own: Record<string, string>) => string } {
  const named = new Map<string, Set<string>>()
  for (const file of files) {
    const source = readFileSync(new URL(`./main/${file}.ts`, import.meta.url), 'utf8')
    for (const [, names, from] of source.matchAll(/^import \{ (.+) \} from '(\.[^']+)'$/gm)) {
      if (real.includes(from!)) continue
      const all = named.get(from!) ?? new Set<string>()
      for (const name of names!.split(', ')) if (!name.startsWith('type ')) all.add(name)
      named.set(from!, all)
    }
  }
  const idle = Object.fromEntries([...named].map(([from, names]) => [from, [...names].map((name) => `export const ${name} = () => {}`).join('\n')]))
  const besides = (from: string, own: Record<string, string>): string =>
    Object.entries(own).reduce((all, [name, is]) => all.replace(`export const ${name} = () => {}`, () => `export const ${name} = ${is}`), idle[from]!)
  return { idle, besides }
}

/** `standIns` gives, by module name, the source a test loads in that module's place. */
export function loadAsBuilt(standIns: Record<string, string> = {}): void {
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(standIns, specifier)) return { url: `stand-in:${specifier}`, shortCircuit: true }
      if (context.parentURL?.includes('/apps/desktop/src/') && specifier.startsWith('.') && !/\.[cm]?[jt]sx?(\?.*)?$/.test(specifier)) return next(`${specifier}.ts`, context)
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url.startsWith('stand-in:')) return { format: 'module', source: standIns[url.slice('stand-in:'.length)], shortCircuit: true }
      return next(url, context)
    },
  })
}
