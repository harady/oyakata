// What may be asked about the changes of a folder on another machine: only reading. Each is the
// function that reads a folder here, run there by the folder worker, so its own limits hold there
// too: a folder of a session, a path that stays in the repository, no filters before it is trusted.

import { branchChanges, changeConflict, changeDiff, changeImages, comparisonBranches, comparisonCommits, folderOk, gitOperation } from '../changes'
import { repositoriesInside } from '../repositoriesInside'

export const changeCalls = {
  'changes:repositories': (folders: unknown) => repositoriesInside(Array.isArray(folders) ? folders.filter(folderOk) : []),
  'changes:list': branchChanges,
  'changes:branches': comparisonBranches,
  'changes:commits': comparisonCommits,
  'changes:operation': gitOperation,
  'changes:diff': changeDiff,
  'changes:images': changeImages,
  'changes:conflict': changeConflict,
}
