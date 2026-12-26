import remarkGfm from 'remark-gfm'
import { drawTags } from './drawnTags.ts'

/**
 * GitHub's Markdown, as every place that draws or searches it reads it: tables, task lists, bare
 * links, and text struck through between two tildes on each side.
 *
 * One tilde strikes nothing through. It is how ranges are written in Japanese, Chinese and Korean
 * ("1~3月", "10:00~12:00"), so two ranges in a sentence would lose their tildes and have all the
 * words between them struck through.
 */
export const githubMarkdown: [typeof remarkGfm, { singleTilde: boolean }] = [remarkGfm, { singleTilde: false }]

/** A Markdown tree node, as far as `breakTags` reads it. */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

/**
 * `<br>` is a line break. Raw HTML is otherwise shown as text, but a cell of a table has no other
 * way to hold two lines, and agents write it so. The few other tags that are drawn are made here
 * too (see drawnTags.ts), so that every place that draws or searches Markdown reads them alike.
 */
export function breakTags() {
  const visit = (node: MdNode): void => {
    if (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value?.trim() ?? '')) {
      node.type = 'break'
      delete node.value
    }
    node.children?.forEach(visit)
  }
  return (tree: MdNode) => {
    drawTags(tree)
    visit(tree)
  }
}
