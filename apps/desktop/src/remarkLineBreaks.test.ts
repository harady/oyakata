import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkLineBreaks } from './renderer/src/remarkLineBreaks.ts'

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkLineBreaks] }, text))
const breaks = (text: string) => (html(text).match(/<br\s*\/?>/g) ?? []).length

test('a single line break, two trailing spaces and a backslash each make one break, so three lines are three lines', () => {
  assert.equal(breaks('a\nb\nc'), 2)
  assert.equal(breaks('a  \nb  \nc'), 2)
  assert.equal(breaks('a\\\nb\\\nc'), 2)
})

test('code, lists, tables and separate paragraphs are left as they are', () => {
  assert.equal(breaks('```\na\nb\n```'), 0)
  assert.equal(breaks('`a`\n\nb'), 0)
  assert.equal(breaks('- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |'), 0)
  assert.equal(breaks('- one\n  more of one'), 1)
})

test('words around a break stay, and a break leaves no empty piece', () => {
  assert.match(html('first line\nsecond *line*'), /first line<br\s*\/?>\s*second <em>line<\/em>/)
})
