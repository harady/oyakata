import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import { replyText } from './shared/chatFindText.ts'
import { breakTags, githubMarkdown } from './shared/markdownFlavor.ts'

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [githubMarkdown] }, text))

test('ranges written with one tilde keep their tildes, and nothing between them is struck through', () => {
  for (const text of ['1~3月は不完全なので、4~9月で比べます。', '10:00~12:00 と 13:00~15:00', 'takes 5~10 min, or 20~30 min']) {
    assert.equal(html(text), `<p>${text}</p>`)
    assert.equal(replyText(text), text, 'find in chat reads it as it is drawn')
  }
})

test('two tildes on each side still strike through, and tables are still drawn', () => {
  assert.equal(html('~~old~~ new'), '<p><del>old</del> new</p>')
  assert.equal(replyText('~~old~~ new'), 'old new')
  assert.match(html('| a |\n|---|\n| 1~2 and 3~4 |'), /<td>1~2 and 3~4<\/td>/)
})

test('every place that reads Markdown takes it from here', () => {
  const src = import.meta.dirname
  const own = (readdirSync(src, { recursive: true }) as string[]).filter((file) =>
    /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && readFileSync(join(src, file), 'utf8').includes("from 'remark-gfm'"))
  assert.deepEqual(own.map((file) => file.replaceAll('\\', '/')), ['shared/markdownFlavor.ts'])
})

test('a <br> is a line break, in a table too, and other tags stay as they were written', () => {
  const drawn = (text: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [githubMarkdown, breakTags] }, text))
  assert.match(drawn('| a | b |\n| --- | --- |\n| one<br>two<BR />three | x |'), /<td>one<br\/>\s*two<br\/>\s*three<\/td><td>x<\/td>/)
  assert.match(drawn('before<br/>after'), /before<br\/>\s*after/)
  assert.doesNotMatch(drawn('above\n\n<br>\n\nbelow'), /&lt;br/)
  assert.match(drawn('`<br>` and <brand> and <b>x</b>'), /<code>&lt;br&gt;<\/code> and &lt;brand&gt; and &lt;b&gt;x&lt;\/b&gt;/)
  // Find reads it as it is drawn.
  assert.doesNotMatch(replyText('one<br>two'), /<br>/)
})
