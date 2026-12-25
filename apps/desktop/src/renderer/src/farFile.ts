// A file of a session on another machine, as the app names it: the machine at its head and the
// path there (see place.ts in @oyakata/core).

import { isHere, parsePlace, placeText } from '@oyakata/core'

/** The file a session on another machine names, from its folder `cwd` when relative; null for one of this computer. */
export function farFile(target: string, cwd?: string): { place: string; path: string } | null {
  const machine = parsePlace(isHere(target) ? (cwd ?? '') : target)?.machine
  if (!machine) return null
  const place = !isHere(target) ? target
    : /^([a-z]:[\\/]|[\\/]|~[\\/])/i.test(target) ? placeText(machine, target)
      : `${cwd!.replace(/[\\/]+$/, '')}/${target}`
  return { place, path: parsePlace(place)?.path ?? target }
}

/**
 * Where the file is there, for what is given its place: one named by `./`, `../` or `~/` is asked
 * for on that machine, which knows what they stand for. Null when it is not in the session's folder there.
 */
export async function farPlace(target: string, cwd?: string): Promise<string | null> {
  const far = farFile(target, cwd)
  if (!far) return null
  if (parsePlace(far.place) && !/^~[\\/]/.test(target)) return far.place
  return window.oyakata.chatEditorPath(target, cwd ?? '').catch(() => null)
}
