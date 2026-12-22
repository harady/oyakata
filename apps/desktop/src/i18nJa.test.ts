import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import { ja } from './renderer/src/i18n.ja.ts'

// The Japanese words are in several files (renderer/src/ja/), put together in i18n.ja.ts. The type
// check notices a text translated twice in one file, but not in two: one would hide the other, and a
// correction made to the hidden one would not show. Nor does it notice a file left out.

const SOURCE = join(import.meta.dirname, 'renderer', 'src')
const files = [join(SOURCE, 'i18n.ja.ts'), ...readdirSync(join(SOURCE, 'ja')).map((name) => join(SOURCE, 'ja', name))]

/** The texts a file translates: the keys written in it. */
function keysIn(file: string): string[] {
  const keys: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) keys.push(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  return keys
}

test('each text is translated in one place, and every file of translations is used', () => {
  const where = new Map<string, string[]>()
  for (const file of files) for (const key of keysIn(file)) where.set(key, [...(where.get(key) ?? []), file.slice(SOURCE.length + 1)])
  assert.ok(where.size > 1000, `only ${where.size} texts found`)
  assert.deepEqual([...where].filter(([, at]) => at.length > 1), [])
  assert.deepEqual([...where.keys()].filter((key) => !(key in ja)), [])
  assert.equal(Object.keys(ja).length, where.size)
})
