import test from 'node:test'
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { breakTags, githubMarkdown } from './shared/markdownFlavor.ts'

interface Node {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

const processor = unified().use(remarkParse).use(...githubMarkdown).use(breakTags).use(remarkRehype, { allowDangerousHtml: true })

/** The drawn tree written out: elements as tags, raw HTML (shown as text on the page) between braces. */
function drawn(text: string): string {
  const write = (node: Node): string => {
    if (node.type === 'text') return node.value === '\n' ? '' : node.value ?? ''
    if (node.type === 'raw') return `{${node.value}}`
    const inside = (node.children ?? []).map(write).join('')
    if (node.type !== 'element') return inside
    const said = Object.keys(node.properties ?? {}).length ? ` ${Object.keys(node.properties!).join(' ')}` : ''
    return `<${node.tagName}${said}>${inside}</${node.tagName}>`
  }
  return write(processor.runSync(processor.parse(text)) as Node)
}

test('a folded section with Markdown inside is one element, whatever its attributes', () => {
  assert.equal(
    drawn('<details open onclick="x()">\n<summary>Release notes</summary>\n\nSome **bold** words.\n\n</details>'),
    '<details><summary>Release notes</summary><p>Some <strong>bold</strong> words.</p></details>',
  )
  assert.equal(drawn('<details><summary>One</summary>\n</details>'), '<details><summary>One</summary></details>')
  assert.equal(drawn('<details>\n\n<details>\n\nin\n\n</details>\n\n</details>'), '<details><details><p>in</p></details></details>')
})

test('keys and raised or lowered text are drawn in a line', () => {
  assert.equal(drawn('Press <kbd>Ctrl</kbd>+<kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup>'), '<p>Press <kbd>Ctrl</kbd>+<kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup></p>')
})

test('other HTML stays as written, also inside a folded section', () => {
  assert.equal(drawn('<span style="x">a</span>'), '<p>{<span style="x">}a{</span>}</p>')
  assert.equal(drawn('<details>\n<p>kept</p>\n</details>'), '<details>{<p>kept</p>}</details>')
  assert.equal(drawn('<img src=x onerror=alert(1)>'), '{<img src=x onerror=alert(1)>}')
})

test('a tag with no partner stays as written', () => {
  assert.equal(drawn('Use <kbd> for keys'), '<p>Use {<kbd>} for keys</p>')
  assert.equal(drawn('a </sub> b'), '<p>a {</sub>} b</p>')
  assert.equal(drawn('<details>\n\nnever closed'), '{<details>}<p>never closed</p>')
  assert.equal(drawn('<kbd><sub>a</kbd>'), '<p><kbd>{<sub>}a</kbd></p>')
})

test('code keeps its tags', () => {
  assert.equal(drawn('`<kbd>a</kbd>`'), '<p><code><kbd>a</kbd></code></p>')
  assert.equal(drawn('```\n<details>\n</details>\n```'), '<pre><code><details>\n</details>\n</code></pre>')
})

test('a long run of unclosed tags is read quickly', () => {
  const began = performance.now()
  drawn('<kbd>a '.repeat(3000) + '<details x="')
  assert.ok(performance.now() - began < 3000)
})
