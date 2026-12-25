import { webAddressEnd } from '@oyakata/core'

interface Node {
  type: string
  url?: string
  title?: string | null
  value?: string
  children?: Node[]
}

/**
 * A bare web address in a message is made a link up to the next space, and takes in the Chinese or
 * Japanese sentence that goes on without one. The link is cut back to the address, and the rest is
 * words again. After remarkGfm, which makes those links. One written as a link is left as it is.
 */
export function remarkWebAddresses() {
  const visit = (node: Node): void => {
    if (!node.children) return
    node.children = node.children.flatMap((child): Node[] => {
      const only = child.children?.length === 1 ? child.children[0]! : undefined
      if (child.type !== 'link' || only?.type !== 'text' || !only.value || only.value !== child.url) {
        visit(child)
        return [child]
      }
      const end = webAddressEnd(only.value)
      if (end === only.value.length) return [child]
      return [
        { ...child, url: child.url.slice(0, end), children: [{ ...only, value: only.value.slice(0, end) }] },
        { type: 'text', value: only.value.slice(end) },
      ]
    })
  }
  return (tree: Node) => visit(tree)
}
