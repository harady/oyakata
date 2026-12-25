import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkWebAddresses } from './renderer/src/remarkWebAddresses.ts'

const html = (text: string, plugins = [remarkGfm, remarkWebAddresses]) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins }, text))

test('a bare address is a link up to the Japanese text after it, which stays as words', () => {
  assert.equal(html('先にhttp://localhost:3000を開いて'), '<p>先に<a href="http://localhost:3000">http://localhost:3000</a>を開いて</p>')
  assert.equal(html('- **見る：**（https://example.com/docs）です'), '<ul>\n<li><strong>見る：</strong>（<a href="https://example.com/docs">https://example.com/docs</a>）です</li>\n</ul>')
})

test('other links, and code, are as they were', () => {
  for (const text of ['see https://example.com/a and me@example.com', 'https://example.com/wiki/日本 です',
    '[を見て](http://localhost:3000)を', '`http://localhost:3000を`']) {
    assert.equal(html(text), html(text, [remarkGfm]), text)
  }
})
