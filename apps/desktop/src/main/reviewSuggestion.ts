// Only the desktop can request a write. Look up the exact suggestion again in the
// pull request: the page supplies neither a file name nor the text to write.
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isHere, isProtectedFile, parsePullRequestView, replaceSuggestion, suggestionParts } from '@oyakata/core'
import type { PullRequestReviewComment } from '../shared/api'
import { checkedOutBranch, folderOk, gitIn, indexPath, repoOf, sameFolder, uncommittedFile } from './changes'
import { realInside } from './drivePath'
import { writeOver } from './fileInPlace'
import { appWindows } from './mainContext'
import { listPullRequestReviewComments, reviewResource, viewOf } from './pullRequests'
import { readTextFile } from './readFiles'
import { registeredWorktrees } from './worktrees'
import { writeTextFile } from './writeFiles'

const branchProblem = 'Open this pull request’s branch in a local session to apply suggestions.'
const unavailable = 'This file cannot be edited here.'
const changed = 'These lines have changed. The file was left alone.'
const edited = 'Save or discard your edits to this file first.'
const busy = new Set<string>()
const applied = new Map<string, string>()

function keyOf(url: string, row: PullRequestReviewComment) {
  return createHash('sha256').update(JSON.stringify([url, row.id, row.path, row.suggestion, row.body])).digest('hex')
}

async function worktree(root: string, number: number, url: string) {
  if (!isHere(root)) return
  const result = await viewOf(root, number)
  const pr = 'json' in result && parsePullRequestView(result.json)
  if (!pr || pr.fork || pr.url !== url || pr.number !== number || !['open', 'draft'].includes(pr.state)) return
  const matches = (await registeredWorktrees(root)).filter((w) => w.branch === pr.branch && !w.bare && !w.prunable && folderOk(w.path))
  return matches.length === 1 ? matches[0] : undefined
}

export async function desktopReviewComments(root: string, number: number) {
  const read = await listPullRequestReviewComments(root, number)
  const target = reviewResource(root, number)
  if (!target || !read.ok || !read.comments.some((c) => c.suggestion)) return read
  const tree = await worktree(root, number, target.url).catch(() => undefined)
  for (const row of read.comments) {
    if (!row.suggestion) continue
    row.suggestionKey = keyOf(target.url, row)
    if (!tree) row.suggestionProblem = branchProblem
    else if (applied.has(tree.path + row.suggestionKey)) row.suggestionProblem = 'Already applied.'
  }
  return read
}

function editing(file: string) {
  return [...appWindows.values()].some((w) => (w.hasFileEdits || w.fileSaves) &&
    (!w.editedPaths?.length || w.editedPaths.some((path) => sameFolder(path, file))))
}

export async function reviewSuggestion(root: string, number: number, key: string, part: number, apply: boolean) {
  const target = reviewResource(root, number)
  if (!target || typeof key !== 'string' || !Number.isSafeInteger(part)) return { error: unavailable }
  if (busy.has(key)) return { error: 'A suggestion is being applied.' }
  busy.add(key)
  try {
    const [tree, read] = await Promise.all([worktree(root, number, target.url), listPullRequestReviewComments(root, number)])
    if (!tree) return { error: branchProblem }
    if (!read.ok) return { error: read.error }
    const row = read.comments.find((c) => c.suggestion && keyOf(target.url, c) === key)
    const block = row && suggestionParts(row.body)[part]
    if (!row?.suggestion || !block || !('after' in block)) return { error: 'This suggestion has changed. Reopen the pull request.' }
    const folder = tree.path
    const path = row.path
    if (!indexPath(path) || isProtectedFile(path)) return { error: unavailable }
    const file = join(folder, path)
    const repo = await repoOf(folder)
    if (!repo || !sameFolder(repo.top, folder)) return { error: unavailable }
    const listed = await gitIn(repo, ['ls-files', '-z', '--stage', '--', ':(top,literal)' + path])
    if (!listed.ok || !/^100(?:644|755) [0-9a-f]+ 0\t/.test(listed.out) || listed.out.split('\t').slice(1).join('\t') !== path + '\0') return { error: unavailable }
    const [top, real] = await realInside(folder, file)
    if (relative(top, real) !== relative(folder, file) || (await lstat(real)).nlink !== 1) return { error: unavailable }
    const current = await readTextFile(file, folder)
    if ('error' in current) return { error: unavailable }
    if (editing(file)) return { error: edited }
    const id = folder + key
    if (applied.has(id)) return { error: 'Already applied.' }
    const text = replaceSuggestion(current.text, row.suggestion, block.after)
    if (text === null || text === current.text) return { error: changed }
    if (await checkedOutBranch(folder) !== tree.branch) return { error: branchProblem }
    if (apply !== true) return { folder, applied: false }
    const saved = await writeTextFile(file, text, current.text, current.bom, false, (path, bytes, expected) => {
      if (!sameFolder(path, real) || editing(file)) return Promise.resolve('changed')
      return writeOver(path, bytes, expected)
    })
    if ('error' in saved) return { error: editing(file) ? edited : saved.error === 'changed' ? changed : unavailable }
    applied.set(id, file)
    if (applied.size > 500) applied.delete(applied.keys().next().value!)
    const change = await uncommittedFile(repo, path, 'unstaged').catch(() => null)
    return { folder, applied: true, file: change ?? undefined }
  } catch {
    return { error: unavailable }
  } finally {
    busy.delete(key)
  }
}
