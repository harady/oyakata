// Files that import each other in a ring (a from b, b from a, or by way of others) can only be
// understood, tested and moved together. The rings there are, are listed here, and none may take in
// another file: when this test fails, it says which import closes the ring and where to take its
// names from instead. A file that leaves a ring is taken off the list.
//
// What counts is what a file runs with: `import type` closes no ring, nor does an `import()` made later.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, posix, sep } from 'node:path'
import ts from 'typescript'

const root = join(import.meta.dirname, '..', '..', '..')
const CORE = 'packages/core/src/'
const APP = 'apps/desktop/src/'
const BARREL = `${CORE}index.ts`

/** The rings there are: the folder, and its files without their ending. */
const RINGS: readonly [folder: string, files: string][] = [
  // Most take a value back from index.ts, which passes on what all of them make.
  [CORE, `accounts agentInfo archivedWorkbenches botState botWakes browserPages claudeStream cli closedTabs
    codexAppServer codexChat codexFolderSettings codexHandOver composerPicker conversationGone conversationSearch
    delegatedTurns farCli farConversations handOffOffers handoff heldMail history index jumpPalette limitWait mobile
    mobileHistory mobileStart otherComputer projectFolders quickCommands resume sameShape scheduleAccess
    scheduleCommand scheduled sessionCompact sessionFlags sessionSend settings settingsFile signIn tabMove tabWindow
    trustedFolders usage yourTurn`],
  [CORE, 'diffNotes documentNotes'],
  [`${APP}main/`, 'folderTrust gitRun madeFolders repoFilters submodules worktreeRemoval worktreeSubmodules worktrees'],
  [`${APP}main/`, 'hostRestart quit updateAloneHere windowManager'],
  [`${APP}main/`, 'pullRequestComments pullRequestEdit pullRequests'],
  [`${APP}main/`, 'finishedRuns sessionArchive sessionRuntime'],
  [`${APP}main/`, 'changes conflictMarks'],
  [`${APP}renderer/src/`, 'agents signIn terminalLifecycle terminalPool'],
  [`${APP}renderer/src/`, 'usage usageBreakdown'],
]

/** What a file imports and exports, as far as it runs. */
interface Module {
  /** The names it takes from each file. */
  imports: Map<string, Set<string>>
  /** The names it makes. */
  makes: Set<string>
  /** What it passes on: the name it gives, the one it takes ('*' for all), and the file. */
  passes: { as: string; name: string; from: string }[]
}

type Files = ReadonlyMap<string, string>

function resolve(files: Files, from: string, spec: string): string | null {
  if (spec === '@oyakata/core') return BARREL
  if (!spec.startsWith('.')) return null
  const at = posix.join(posix.dirname(from), spec)
  return [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find((f) => files.has(f)) ?? null
}

function read(files: Files, file: string): Module {
  const src = ts.createSourceFile(file, files.get(file)!, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const module: Module = { imports: new Map(), makes: new Set(), passes: [] }
  const takes = (from: string, names: string[]) => module.imports.set(from, new Set([...(module.imports.get(from) ?? []), ...names]))
  for (const st of src.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) {
      const from = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? resolve(files, file, st.moduleSpecifier.text) : null
      if (!from) continue
      if (ts.isExportDeclaration(st)) {
        if (st.isTypeOnly) continue
        const names = st.exportClause && ts.isNamedExports(st.exportClause)
          ? st.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => ({ as: e.name.text, name: (e.propertyName ?? e.name).text }))
          : [{ as: '*', name: '*' }]
        module.passes.push(...names.map((n) => ({ ...n, from })))
        if (names.length) takes(from, names.map((n) => n.name))
        continue
      }
      const clause = st.importClause
      if (!clause) { takes(from, []); continue }
      if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue
      const bound = clause.namedBindings
      const names = [
        ...(clause.name ? ['default'] : []),
        ...(bound && ts.isNamespaceImport(bound) ? ['*'] : []),
        ...(bound && ts.isNamedImports(bound) ? bound.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : []),
      ]
      if (names.length) takes(from, names)
    } else if (ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { if (ts.isIdentifier(d.name)) module.makes.add(d.name.text) }
      else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) module.makes.add(st.name.text)
    }
  }
  return module
}

const readAll = (files: Files): Map<string, Module> => new Map([...files.keys()].map((f) => [f, read(files, f)]))

/** The files that import each other, by whatever way: each ring's, sorted. */
function ringsOf(modules: Map<string, Module>): string[][] {
  const order = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const open = new Set<string>()
  const rings: string[][] = []
  const visit = (file: string): void => {
    order.set(file, order.size)
    low.set(file, order.get(file)!)
    stack.push(file)
    open.add(file)
    for (const next of modules.get(file)!.imports.keys()) {
      if (!order.has(next)) visit(next)
      if (open.has(next)) low.set(file, Math.min(low.get(file)!, low.get(next)!))
    }
    if (low.get(file) !== order.get(file)) return
    const ring = stack.splice(stack.indexOf(file))
    ring.forEach((f) => open.delete(f))
    if (ring.length > 1) rings.push(ring.sort())
  }
  for (const file of modules.keys()) if (!order.has(file)) visit(file)
  return rings
}

/** The file that makes a name `from` gives, through those that only pass it on. */
function madeIn(modules: Map<string, Module>, from: string, name: string, seen = new Set<string>()): string | null {
  const module = modules.get(from)
  if (!module || seen.has(from)) return null
  seen.add(from)
  if (module.makes.has(name)) return from
  for (const p of module.passes) {
    const found = p.as === name ? madeIn(modules, p.from, p.name, seen) ?? p.from : p.as === '*' ? madeIn(modules, p.from, name, seen) : null
    if (found) return found
  }
  return null
}

/** The rings that are not on the list, or have taken in another file: what closes each, and what to do. */
function newRings(files: Files, listed: readonly (readonly string[])[]): string[] {
  const modules = readAll(files)
  return ringsOf(modules).flatMap((ring) => {
    if (listed.some((known) => ring.every((f) => known.includes(f)))) return []
    // The ring of the list most of it is, if any: the others are what came to it.
    const known = listed.map((l) => ring.filter((f) => l.includes(f))).sort((a, b) => b.length - a.length)[0] ?? []
    const came = ring.filter((f) => !known.includes(f))
    return came.map((file) => {
      const lines = [...modules.get(file)!.imports].filter(([to]) => ring.includes(to)).flatMap(([to, names]) => {
        const byPlace = new Map<string, string[]>()
        for (const name of names) {
          const place = madeIn(modules, to, name) ?? to
          byPlace.set(place, [...(byPlace.get(place) ?? []), name])
        }
        if (!names.size) return [`  it runs ${to}`]
        if (names.has('*')) return [`  it imports all of ${to}: import only the names it needs, each from the file that makes it`]
        return [...byPlace].map(([place, some]) => place === to
          ? `  it imports ${some.join(', ')} from ${to}, which makes ${some.length > 1 ? 'them' : 'it'}: move ${some.length > 1 ? 'them' : 'it'} to a file that imports nothing of this ring, or have the caller give it`
          : `  it imports ${some.join(', ')} from ${to}: import ${some.length > 1 ? 'them' : 'it'} from ${place} instead, which makes ${some.length > 1 ? 'them' : 'it'}`)
      })
      return [`${file} is now in a ring of ${ring.length} files that import each other. Cut one side of it:`, ...lines].join('\n')
    })
  })
}

function sources(folder: string): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && /\.tsx?$/.test(d.name) && !/\.test\.tsx?$|\.d\.ts$/.test(d.name))
    .map((d) => join(d.parentPath, d.name).slice(root.length + 1).split(sep).join('/'))
}

test('no further file imports in a ring', () => {
  const files = new Map([...sources(CORE), ...sources(APP)].map((f) => [f, readFileSync(join(root, f), 'utf8')]))
  assert.ok(files.has(BARREL) && files.has(`${APP}main/index.ts`) && files.has(`${APP}renderer/src/App.tsx`))
  const listed = RINGS.map(([folder, names]) => names.split(/\s+/).map((n) => folder + n).map((f) => (files.has(`${f}.tsx`) ? `${f}.tsx` : `${f}.ts`)))
  const found = newRings(files, listed)
  assert.ok(found.length === 0, `\n${found.join('\n\n')}`)
})

test('a file that comes to a ring is told of, with where to take its names from', () => {
  const files = (more: Record<string, string>) => new Map(Object.entries({
    [BARREL]: "export * from './names.ts'\nexport { list } from './list.ts'\nexport const state = 1\n",
    [`${CORE}names.ts`]: 'export const nameOf = () => 1\n',
    [`${CORE}list.ts`]: "import { state } from './index.ts'\nexport const list = () => state\n",
    ...more,
  }))
  const listed = [[BARREL, `${CORE}list.ts`]]
  assert.deepEqual(newRings(files({}), listed), [])
  // One that nothing in the ring imports, one that takes only types, and one that imports later are in none.
  assert.deepEqual(newRings(files({
    [`${APP}main/apart.ts`]: "import { state } from '@oyakata/core'\nexport const apart = state\n",
    [`${CORE}names.ts`]: "import type { list } from './index.ts'\nimport { type state } from './index.ts'\nexport const nameOf = () => import('./index.ts')\n",
  }), listed), [])

  const [told, ...others] = newRings(files({ [`${CORE}names.ts`]: "import { list, state } from './index.ts'\nexport const nameOf = () => list() + state\n" }), listed)
  assert.equal(others.length, 0)
  assert.match(told!, /^packages\/core\/src\/names\.ts is now in a ring of 3 files/)
  assert.match(told!, /imports list from packages\/core\/src\/index\.ts: import it from packages\/core\/src\/list\.ts instead/)
  assert.match(told!, /imports state from packages\/core\/src\/index\.ts, which makes it: move it to a file/)

  const [all] = newRings(files({ [`${CORE}names.ts`]: "import * as core from './index.ts'\nexport const nameOf = () => core.state\n" }), listed)
  assert.match(all!, /it imports all of packages\/core\/src\/index\.ts: import only the names it needs/)

  // Two rings of the list that become one, and a ring of its own.
  const two = { [`${CORE}a.ts`]: "import { b } from './b.ts'\nexport const a = () => b\n", [`${CORE}b.ts`]: "import { a } from './a.ts'\nexport const b = () => a\n" }
  assert.equal(newRings(files(two), listed).length, 2)
  assert.deepEqual(newRings(files(two), [...listed, Object.keys(two)]), [])
  const joined = { ...two, [`${CORE}names.ts`]: "import { a } from './a.ts'\nexport const nameOf = () => a\n", [`${CORE}b.ts`]: "import { a } from './a.ts'\nimport { state } from './index.ts'\nexport const b = () => [a, state]\n" }
  assert.ok(newRings(files(joined), [...listed, Object.keys(two)]).length > 0)
})
