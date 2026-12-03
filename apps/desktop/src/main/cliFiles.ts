import { isAbsolute, relative, resolve, sep } from 'node:path'
import { insidePath, isNetworkPath, parseFileMarks, type CliFileRequest, type CliReply, type OpenChangeRequest, type OpenChangedFilesRequest } from '@oyakata/core'
import { folderOk, gitIn, repoOf, uncommittedFile } from './changes'
import { changeFilePath } from './files'
import { isInRealDirectory } from './realDirectory'

const MAX_OPEN = 20

export async function prepareFileCommand(home: string, from: string, request: CliFileRequest): Promise<CliReply | OpenChangeRequest | OpenChangedFilesRequest> {
  if (!folderOk(home)) return { ok: false, message: 'oyakata: this session has no known local folder' }
  const repo = await repoOf(home)
  if (!repo || isNetworkPath(repo.top) || isNetworkPath(repo.gitDir)) {
    return { ok: false, message: 'oyakata: this session has no local Git checkout' }
  }
  if (request.action === 'diff') {
    if (!isAbsolute(request.file) && (isNetworkPath(from) || !(await isInRealDirectory(from, home)))) {
      return { ok: false, message: 'oyakata: use a path in this session’s folder' }
    }
    const absolute = resolve(from, request.file)
    if (!insidePath(relative(home, absolute)) || isNetworkPath(absolute)) {
      return { ok: false, message: 'oyakata: use a path in this session’s folder' }
    }
    const path = relative(repo.top, absolute).split(sep).join('/')
    const file = await uncommittedFile(repo, path, request.scope)
    if (file === undefined) return { ok: false, message: 'oyakata: could not read the requested Git change' }
    if (!file) return { ok: false, message: `oyakata: no ${request.scope} change for this file` }
    return { kind: 'open-change', folder: home, file, scope: request.scope, json: request.json }
  }
  const status = await gitIn(repo, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=all'])
  if (!status.ok) return { ok: false, message: 'oyakata: could not list changed files' }
  const paths = new Set<string>()
  for (const [path, mark] of parseFileMarks(status.out).files) {
    if (mark === 'deleted' || !insidePath(relative(home, resolve(repo.top, path)))) continue
    const file = await changeFilePath(home, path)
    if (file) paths.add(file)
    if (paths.size > MAX_OPEN) break
  }
  return { kind: 'open-changed-files', folder: home, files: [...paths].slice(0, MAX_OPEN), more: paths.size > MAX_OPEN, json: request.json }
}
