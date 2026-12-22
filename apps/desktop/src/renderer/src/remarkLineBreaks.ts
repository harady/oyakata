// A line break an agent writes inside a paragraph stays a line break in the chat, as in its terminal:
// Markdown folds a single one into a space, so lines written one under the other with no list marks
// (a listing, steps, a poem) ran into one line. Each one becomes the same break a trailing double
// space or a backslash makes, so the three ways to write one look alike.

/** A Markdown tree node, as far as this pass reads it. */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

export function remarkLineBreaks() {
  const visit = (node: MdNode): void => {
    if (node.type === 'code' || node.type === 'inlineCode' || !node.children) return
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== 'text' || !child.value?.includes('\n')) {
        visit(child)
        return [child]
      }
      return child.value.split('\n').flatMap((line, i): MdNode[] => [...(i ? [{ type: 'break' }] : []), ...(line ? [{ type: 'text', value: line }] : [])])
    })
  }
  return (tree: MdNode) => visit(tree)
}
