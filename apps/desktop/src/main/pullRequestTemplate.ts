import { pullRequestTemplatePath, TEMPLATE_FOLDERS } from '@oyakata/core'
import { gitIn, type Repo } from './changes'

/**
 * The repository's pull request template as it stands on the base branch, read from Git and not from
 * the folder, so a link in its place leads nowhere. Undefined when there is none or it cannot be read.
 */
export async function pullRequestTemplate(repo: Repo, ref: string): Promise<string | undefined> {
  const top = ['ls-tree', '-z', '--full-tree', ref, '--']
  const lists = await Promise.all([gitIn(repo, top), gitIn(repo, [...top, ...TEMPLATE_FOLDERS.filter(Boolean)])])
  const files = new Map(lists.flatMap((list) => list.ok ? list.out.split('\0') : []).flatMap((line) => {
    const file = /^100\d{3} blob ([0-9a-f]{40,64})\t(.+)$/s.exec(line)
    return file ? [[file[2]!, file[1]!] as const] : []
  }))
  const path = pullRequestTemplatePath([...files.keys()])
  const text = path && await gitIn(repo, ['cat-file', 'blob', files.get(path)!])
  return text && text.ok ? text.out : undefined
}
