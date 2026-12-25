import type { Session, SessionWorktree } from '@oyakata/core'

type Check = (root: string, path: string) => Promise<boolean>

export async function archiveHasChanges(tree: SessionWorktree, check: Check): Promise<boolean> {
  const dirty = await Promise.all([tree, ...(tree.others ?? [])].map((o) => check(o.root, o.path).catch(() => false)))
  return dirty.includes(true)
}

/** The archive has already succeeded. A slow Git check must not time out the CLI reply. */
export async function archiveReply({ title, worktree }: Pick<Session, 'title' | 'worktree'>, check: Check, waitMs = 1500): Promise<string> {
  const message = `Archived "${title}"`
  if (!worktree) return message
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), waitMs) })
  const dirty = await archiveHasChanges(worktree, (root, path) => Promise.race([check(root, path), timeout]))
  clearTimeout(timer)
  return dirty ? `${message}. Its worktree has uncommitted changes. The files were kept.` : message
}
