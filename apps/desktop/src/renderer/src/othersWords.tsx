// What people wrote on a pull request, drawn from its Markdown, on the computer and on the phone's page. Anybody may have
// written it: raw HTML stays text, nothing is fetched to draw it (a picture is a link to it), and a
// link says where it leads. `className`: how the screen it stands on sets it.

import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { breakTags, githubMarkdown } from '../../shared/markdownFlavor'
import { t } from './i18n'
import { remarkLineBreaks } from './remarkLineBreaks'
import { remarkWebAddresses } from './remarkWebAddresses'
import { linkPlace } from './linkPlace'

/** A node of the page to be, as far as it is read here. */
interface Node {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

const wordsOf = (node: Node | undefined): string => node?.value ?? node?.children?.map(wordsOf).join('') ?? ''

/** A picture becomes a link to it, or its name alone where it stands in a link already. */
function picturesAsLinks() {
  const visit = (node: Node, inLink: boolean): void => {
    node.children = node.children?.map((child) => {
      if (child.tagName !== 'img') {
        visit(child, inLink || child.tagName === 'a')
        return child
      }
      const alt = typeof child.properties?.alt === 'string' ? child.properties.alt.trim() : ''
      const words: Node = { type: 'text', value: alt ? t('Image: {name}', { name: alt }) : t('Image') }
      return inLink ? words : { type: 'element', tagName: 'a', properties: { href: child.properties?.src }, children: [words] }
    })
  }
  return (tree: Node) => visit(tree, false)
}

const COMPONENTS: Components = {
  a: ({ node, href, children }) => {
    const to = linkPlace(wordsOf(node as Node | undefined), href)
    if (!to) return <>{children}</>
    return <><a href={to.href} target="_blank" rel="noreferrer">{children}</a>{to.place && <> <bdi className="link-place" dir="ltr">({to.place})</bdi></>}</>
  },
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
}

export const OthersWords = memo(function OthersWords({ text, className }: { text: string; className: string }) {
  return (
    <div className={`md ${className}`} dir="auto">
      <Markdown remarkPlugins={[githubMarkdown, breakTags, remarkWebAddresses, remarkLineBreaks]} rehypePlugins={[picturesAsLinks]} components={COMPONENTS}>{text}</Markdown>
    </div>
  )
})
