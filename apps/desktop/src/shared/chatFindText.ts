// What the chat's find (Ctrl+F) looks in, and how it counts: the page for what it has read, the
// chat worker for the rest of a long conversation (chatSearch.ts). Both count alike, so a match
// found in the file is the same match once its part is read.

import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { breakTags, githubMarkdown } from './markdownFlavor.ts'
import { texMarks } from './texMarks.ts'
import remarkRehype from 'remark-rehype'
import type { ChatText, ChatUser } from '@oyakata/core'

/** Where a query matches: as written, in any case. */
export const findPattern = (query: string): RegExp => new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')

const markdown = unified().use(remarkParse).use(...githubMarkdown).use(breakTags).use(remarkRehype, { allowDangerousHtml: true })

interface MarkdownNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: MarkdownNode[]
}

function appendMarkdownText(node: MarkdownNode, parts: string[]): void {
  // Like the message renderer, keep literal HTML (but for <br>) as text and hide URLs behind link labels.
  if (node.type === 'text' || node.type === 'raw') {
    parts.push(node.value ?? '')
    return
  }
  // Mermaid source is replaced with a diagram. The code block's header is UI, not message text.
  const classNames = node.properties?.className
  if (node.tagName === 'code' && Array.isArray(classNames) && classNames.includes('language-mermaid')) return
  for (const child of node.children ?? []) appendMarkdownText(child, parts)
}

/** The text of a reply as it reads on the page (its Markdown drawn). */
export function replyText(text: string): string {
  const parts: string[] = []
  const source = texMarks(text)
  appendMarkdownText(markdown.runSync(markdown.parse(source)) as MarkdownNode, parts)
  return parts.join('')
}

/** The text find looks in: a message as written, a reply as it reads. */
export const findText = (item: ChatUser | ChatText): string => (item.kind === 'text' ? replyText(item.text) : item.text)

/** How many times `pattern` (see findPattern) is in `text`. */
export function countMatches(text: string, pattern: RegExp): number {
  let count = 0
  for (const _ of text.matchAll(pattern)) count++
  return count
}

/**
 * The part of a query that is in a conversation file's line as it is in the message: its longest
 * word, without Markdown's marks at its ends (a reply's Markdown is drawn before it is looked in),
 * and none with what JSON writes otherwise (a quote, a backslash). Empty when there is none.
 */
export function rawWordOf(query: string): string {
  let word = ''
  for (const part of query.split(/[\s"\\]+/)) {
    const bare = part.replace(/^[*_~`[\]()#>!|<]+|[*_~`[\]()#>!|<]+$/g, '')
    if (bare.length > word.length) word = bare
  }
  return word
}

/** A place find found in a conversation's file: the message (or reply) and how many times. */
export interface ChatFindHit {
  /** Where its line starts in the file. */
  at: number
  id: string
  count: number
}
