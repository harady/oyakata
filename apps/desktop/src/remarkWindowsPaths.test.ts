import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { mayNameWindowsPath, remarkWindowsPaths } from './renderer/src/remarkWindowsPaths.ts'
import { videoPath } from './renderer/src/videoPath.ts'

const drawn = (text: string, plugins = [remarkGfm, remarkWindowsPaths]) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins, urlTransform: (url: string) => url, children: text }))
const words = (text: string) => drawn(text).replace(/^<p>|<\/p>$/g, '')

test('a Windows path keeps each of its backslashes', () => {
  for (const path of [
    'C:\\Users\\me\\.claude\\skills\\_drafts\\a.md',
    'c:\\logs\\*.log',
    'D:\\site\\app\\[id]\\page.tsx',
    'C:\\Users\\Ann Lee\\.claude',
    'C:\\my_dir\\_a_b\\-x\\#1\\~tmp',
    'C:\\Users\\',
  ]) {
    assert.equal(words(path), path)
    assert.equal(words(`See ${path} for more`), `See ${path} for more`)
    assert.equal(words(`(${path}`), `(${path}`)
  }
  assert.equal(words('**C:\\a\\.b**'), '<strong>C:\\a\\.b</strong>')
  assert.equal(words('~~C:\\a\\.b~~ and ~~old C:\\PROGRA~1\\x~~'), '<del>C:\\a\\.b</del> and <del>old C:\\PROGRA~1\\x</del>')
  assert.equal(words('~~C:\\a\\.b~~は古い'), '<del>C:\\a\\.b</del>は古い')
  for (const path of ['C:\\a~~b\\.c', 'C:\\a~~\\.c', 'C:\\a~~~\\.c']) assert.equal(words(path), path)
  assert.equal(words('(C:\\a\\.b), then *this*'), '(C:\\a\\.b), then <em>this</em>')
  assert.equal(words('C:\\a\\.b and D:\\c\\.d'), 'C:\\a\\.b and D:\\c\\.d')
  assert.ok(drawn('| at |\n| - |\n| C:\\a\\.b |').includes('<td>C:\\a\\.b</td>'))
  assert.ok(drawn('- C:\\a\\\n- C:\\b\\').includes('<li>C:\\a\\</li>'))
})

test('a text is read for such paths only when it may name one, and reads the same without that when it does not', () => {
  for (const text of ['C:\\Users\\me\\.claude', '(d:\\a\\_b', '[it](C:\\a\\.b.md)', '![it](<C:\\a b\\.c.mp4>)']) {
    assert.ok(mayNameWindowsPath(text), text)
    assert.notEqual(drawn(text), drawn(text, [remarkGfm]), text)
  }
  for (const text of [
    '',
    'Moved **the helper** into its own file: \\*done\\*',
    'C:/Users/me/\\_a and C: \\_b and C:',
    '1:\\_a and あ:\\_b',
    'C&#58;\\_a and C\\:\\_b',
    'C:\n\\_a',
    '[it](C:%5Ca%5C.b) and [it](/a/\\_b) and \\\\server\\_share',
  ]) {
    assert.ok(!mayNameWindowsPath(text), text)
    assert.equal(drawn(text), drawn(text, [remarkGfm]), text)
  }
})

test('elsewhere a backslash escapes as before, and so does one of a doubled pair', () => {
  for (const text of [
    '\\*not bold\\* and 1\\. and snake\\_case and \\[x\\]',
    'C:\\\\Users\\\\me\\\\.claude',
    'C:\\a then \\*plain\\*',
    'abc:\\_x',
    '_C:\\a_',
    'Note: \\_x https://example.com/\\_a me@example.com',
    '`C:\\a\\.b`',
    'line\\\nnext',
  ]) assert.equal(drawn(text), drawn(text, [remarkGfm]), text)
  assert.equal(words('C:\\\\Users\\\\me\\\\.claude'), 'C:\\Users\\me\\.claude')
})

test('a video named by a Windows path is that file', () => {
  assert.ok(drawn('![a](C:\\Users\\me\\.claude\\_a.mp4)').includes('<img src="C:%5CUsers%5Cme%5C.claude%5C_a.mp4" alt="a"/>'))
  assert.equal(videoPath('C:%5CUsers%5Cme%5C.claude%5C_a.mp4'), 'C:\\Users\\me\\.claude\\_a.mp4')
})

test('a link to a Windows path leads to that path', () => {
  assert.equal(words('[a](C:\\Users\\me\\.claude\\a.md)'), '<a href="C:%5CUsers%5Cme%5C.claude%5Ca.md">a</a>')
  assert.equal(words('[a](<C:\\my dir\\_a.md>)'), '<a href="C:%5Cmy%20dir%5C_a.md">a</a>')
  assert.equal(drawn('[a](C:\\\\b\\\\_a.md)'), drawn('[a](C:\\\\b\\\\_a.md)', [remarkGfm]))
  assert.equal(drawn('[a](C:\\b "Title")'), drawn('[a](C:\\b "Title")', [remarkGfm]))
})
