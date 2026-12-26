import { createContext } from 'react'

/**
 * The file last opened in the Changes panel, so that moving to another worktree of the same
 * repository (another agent's answer to the same request, say) shows that file's changes there too.
 * Only a file opened by hand counts, and closing it by hand forgets it.
 */
export type OpenedFile = { root: string; folder: string; path: string }

let last: OpenedFile | undefined

export function noteOpened(file: OpenedFile): void {
  last = file
}

/** Closed by hand in a worktree of the repository at `root` (unknown: any). */
export function noteClosed(path: string, root?: string): void {
  if (last?.path === path && (root === undefined || last.root === root)) last = undefined
}

export function forgetOpened(): void {
  last = undefined
}

/** The path to open in `folder`, a worktree of the repository at `root`: the one last opened in another of its worktrees. */
export function followedPath(opened: OpenedFile | undefined, root: string, folder: string): string | undefined {
  return opened && opened.root === root && opened.folder !== folder ? opened.path : undefined
}

export function followed(root: string, folder: string): string | undefined {
  return followedPath(last, root, folder)
}

/** For the rows of one folder: its repository, and the path to open once (`take` says yes the first time only). */
export const FollowContext = createContext<{ root?: string; folder: string; take: (path: string) => boolean } | null>(null)
