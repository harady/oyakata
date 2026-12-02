import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const main = join(import.meta.dirname, 'main')
const boundary = join(main, 'outsideApp.ts')
const shellOpenMethods = new Set(['openPath', 'openExternal', 'showItemInFolder'])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.(ts|tsx|mts|cts)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
}

function directOpens(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const bad: string[] = []
  const visit = (node: ts.Node) => {
    const name = ts.isPropertyAccessExpression(node) ? node.name
      : ts.isElementAccessExpression(node) ? node.argumentExpression
      : ts.isBindingElement(node) ? (node.propertyName ?? node.name)
      : undefined
    if (name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && shellOpenMethods.has(name.text)) {
      const line = source.getLineAndCharacterOfPosition(name.getStart(source)).line + 1
      bad.push(`${file}:${line} uses ${name.text} outside main/outsideApp.ts`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return bad
}

test('only main/outsideApp.ts opens paths, URLs or folders through the OS', () => {
  const files = sources(main)
  assert.ok(files.includes(boundary) && files.includes(join(main, 'index.ts')))
  const violations = files.filter((file) => file !== boundary).flatMap((file) =>
    directOpens(relative(main, file), readFileSync(file, 'utf8')),
  )
  assert.deepEqual(violations, [])
})

test('the source check catches aliased shell access and extracted methods', () => {
  const violations = directOpens('fixture.ts', [
    'shell.openPath(path)',
    "os['openExternal'](url)",
    'const { showItemInFolder: show } = shell',
    '// shell.openExternal(url)',
    'shell.beep()',
  ].join('\n'))
  assert.deepEqual(violations, [
    'fixture.ts:1 uses openPath outside main/outsideApp.ts',
    'fixture.ts:2 uses openExternal outside main/outsideApp.ts',
    'fixture.ts:3 uses showItemInFolder outside main/outsideApp.ts',
  ])
})
