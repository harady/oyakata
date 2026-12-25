import { appWindows } from './mainContext'
import { sameFolder } from './worktrees'

/** An unsaved edit or a save still in progress, including in another window. */
export function editingFile(file: string): boolean {
  return [...appWindows.values()].some((w) => (w.hasFileEdits || w.fileSaves) &&
    (!w.editedPaths?.length || w.editedPaths.some((path) => sameFolder(path, file))))
}
