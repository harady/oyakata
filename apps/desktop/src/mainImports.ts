// For tests of main-process modules as they are written: their imports leave out `.ts` (the build
// adds it), and some name modules only the running app has, which a test stands in for.

import { registerHooks } from 'node:module'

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

/**
 * For tests with real git that are not about trust: their folders are taken as trusted by the person,
 * as a project in use is. In one that is not, git is asked several more things before each reading
 * (see changesBeforeTrust.test.ts, which has the tests of that).
 */
export function inTrustedFolders(): void {
  process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'
}
