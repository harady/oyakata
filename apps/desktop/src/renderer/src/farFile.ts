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
