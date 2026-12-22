import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

// The preload asks main for things by channel name. A channel main no longer registers (its handler
// moved to another file and the registration left behind) fails only when that call is made, which
// neither the type check nor a screen test that does not reach it would notice.

const preload = join(import.meta.dirname, 'preload')
const main = join(import.meta.dirname, 'main')
const asked = new Set(['invoke', 'send', 'sendSync'])
const registered = new Set(['handle', 'handleOnce', 'on', 'once'])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.(ts|tsx|mts|cts)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
}

interface Call {
  method: string
  channel: string | null
  where: string
}

function calls(file: string, methods: Set<string>, on?: string): Call[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: Call[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const callee = node.expression
      const target = ts.isIdentifier(callee.expression) ? callee.expression.text : null
      if (methods.has(callee.name.text) && (on === undefined || target === on)) {
        const first = node.arguments[0]
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        found.push({
          method: callee.name.text,
          channel: first && ts.isStringLiteralLike(first) ? first.text : null,
          where: `${relative(import.meta.dirname, file)}:${line}`,
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

test('every channel the preload asks main for is registered somewhere in main', () => {
  // Every file of it: a part moved out of index.ts is looked at too.
  const asks = sources(preload).flatMap((file) => calls(file, asked, 'ipcRenderer'))
  assert.ok(asks.length > 100, `only ${asks.length} calls found in the preload`)
  // A name made at run time could not be checked here.
  assert.deepEqual(asks.filter((a) => a.channel === null).map((a) => a.where), [])

  const names = new Set(
    sources(main).flatMap((file) => calls(file, registered).map((c) => c.channel).filter((c): c is string => c !== null)),
  )
  const missing = asks.filter((a) => !names.has(a.channel!)).map((a) => `${a.where} ${a.method}('${a.channel}')`)
  assert.deepEqual(missing, [])
})
