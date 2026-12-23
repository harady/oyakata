import { useEffect, useState } from 'react'

const NONE: Readonly<Record<string, string[]>> = {}

/** What a repository in a folder is shown as: where it is in the folder. */
export const nameInside = (repository: string, folder: string) => repository.slice(folder.length).replace(/^[\\/]+/, '').replaceAll('\\', '/')

/**
 * The repositories in those of `folders` that are in none themselves, by the folder: looked for while
 * the side panel is open, and again when the agent starts or ends a turn, as it may have made one.
 */
export function useRepositoriesInside(folders: readonly string[], open: boolean, busy: boolean): Readonly<Record<string, string[]>> {
  const [found, setFound] = useState(NONE)
  const [again, setAgain] = useState(0)
  const key = open ? folders.join('\n') : ''
  // On another machine, they are known once it is connected.
  useEffect(() => window.oyakata.onFoldersElsewhere(() => setAgain((n) => n + 1)), [])
  useEffect(() => {
    if (!key) return
    let live = true
    const asked = key.split('\n')
    void window.oyakata.repositoriesInside(asked).then((next) => {
      // Those found before stay, so a session shown again has its list at once.
      if (live) setFound((was) => ({ ...was, ...Object.fromEntries(asked.map((folder) => [folder, next[folder] ?? []])) }))
    }, () => {})
    return () => { live = false }
  }, [key, busy, again])
  return found
}
