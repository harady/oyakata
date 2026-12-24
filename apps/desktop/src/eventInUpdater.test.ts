// A function handed to a state setter may run once the event is over, when the event has no element any
// more (React runs it later when another change waits to be drawn). Reading `event.currentTarget` in one
// took the whole window down now and then: read it first, and use what was read. `event.target` stays, but
// its value may be another by then, so it is read first too.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** What runs a function it is given later: a state setter, `update` and the like, a timer, a promise. */
const LATER = /^(?:update|set[A-Z]\w*|change[A-Z]\w*|then|finally|queueMicrotask|requestAnimationFrame)$/

/** What an event is called in the pages, as other things have a `target` too. */
const EVENT = /^(?:e|ev|event)$/

/** The lines where a function handed on to be run later reads the element of an event of the function around it. */
function late(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const visit = (node: ts.Node, inLater: boolean): void => {
    const read = ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) ? node : undefined
    if (inLater && read && (read.name.text === 'currentTarget' || (read.name.text === 'target' && EVENT.test((read.expression as ts.Identifier).text)))) {
      found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
    }
    ts.forEachChild(node, (child) => {
      const call = ts.isCallExpression(node) && node.arguments.includes(child as ts.Expression) ? node.expression : undefined
      const called = call && (ts.isIdentifier(call) ? call.text : ts.isPropertyAccessExpression(call) ? call.name.text : '')
      // A handler written inside such a function has an event of its own.
      const handler = ts.isJsxAttribute(node)
      visit(child, handler ? false : inLater || (!!called && LATER.test(called) && (ts.isArrowFunction(child) || ts.isFunctionExpression(child))))
    })
  }
  visit(file, false)
  return found
}

test('no function that may run after an event reads the element of the event', () => {
  assert.deepEqual(late('a.tsx', 'const a = <input onBlur={(e) => update((s) => rename(s, e.currentTarget.value))} />'), ['a.tsx:1'])
  assert.deepEqual(late('b.tsx', 'const b = <input onBlur={(e) => { const name = e.currentTarget.value; props.update((s) => rename(s, name)) }} />'), [])
  assert.deepEqual(late('c.tsx', 'const c = <input onChange={(e) => update((s) => rename(s, e.target.value))} />'), ['c.tsx:1'])
  assert.deepEqual(late('d.tsx', 'const d = () => update((s) => open(s, link.target))'), [])
  const root = fileURLToPath(new URL('renderer/src/', import.meta.url))
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))
  assert.ok(files.length > 50)
  assert.deepEqual(files.flatMap((f) => late(f, readFileSync(join(root, f), 'utf8'))), [])
})
