import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addedFile, changeLineBreakdown, changeTotals, insidePath, parseNumstat, parseUnifiedDiff } from './index.ts'

test("git's numstat gives each file, renamed and binary ones too", () => {
  const out = ['3\t1\tsrc/a.ts', '0\t0\t', 'old/b.ts', 'new/b.ts', '-\t-\timg/logo.png', '12\t0\tdocs/with\ttab.md', ''].join('\0')
  assert.deepEqual(parseNumstat(out), [
    { path: 'src/a.ts', added: 3, removed: 1 },
    { path: 'new/b.ts', oldPath: 'old/b.ts', added: 0, removed: 0 },
    { path: 'img/logo.png', added: 0, removed: 0, binary: true },
    { path: 'docs/with\ttab.md', added: 12, removed: 0 },
  ])
  assert.deepEqual(parseNumstat(''), [])
})

test("with git's raw entries, an added file is told apart from an edited one", () => {
  const out = [
    ':000000 100644 0000000 1111111 A', 'src/new.ts',
    ':100644 100644 2222222 3333333 M', 'src/a.ts',
    ':100644 100644 4444444 4444444 R100', 'old/b.ts', 'new/b.ts',
    '3\t0\tsrc/new.ts', '1\t1\tsrc/a.ts', '0\t0\t', 'old/b.ts', 'new/b.ts', '',
  ].join('\0')
  assert.deepEqual(parseNumstat(out), [
    { path: 'src/new.ts', added: 3, removed: 0, created: true },
    { path: 'src/a.ts', added: 1, removed: 1 },
    { path: 'new/b.ts', oldPath: 'old/b.ts', added: 0, removed: 0 },
  ])
})

test('a file that clashes in a merge, which git names twice, is one file with its lines', () => {
  const out = [
    ':000000 100644 0000000 0000000 U', 'a.txt', ':100644 100644 1111111 0000000 M', 'a.txt', ':000000 100644 0000000 0000000 U', 'b.png',
    '0\t0\ta.txt', '4\t0\ta.txt', '0\t0\tb.png', '-\t-\tb.png', '1\t0\tc.txt', '',
  ].join('\0')
  assert.deepEqual(parseNumstat(out), [
    { path: 'a.txt', added: 4, removed: 0 },
    { path: 'b.png', added: 0, removed: 0, binary: true },
    { path: 'c.txt', added: 1, removed: 0 },
  ])
})

test("a file's diff keeps the lines' numbers and parts it apart", () => {
  const diff = [
    'diff --git a/a.ts b/a.ts',
    'index 1..2 100644',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -1,3 +1,3 @@',
    ' one',
    '-two',
    '+TWO',
    ' three',
    '@@ -40,2 +40,3 @@ function f() {',
    ' forty',
    '+added',
    ' forty-one',
    '\\ No newline at end of file',
    '',
  ].join('\n')
  const got = parseUnifiedDiff(diff)!
  assert.equal(got.added, 2)
  assert.equal(got.removed, 1)
  assert.deepEqual(
    got.lines.map((l) => [l.kind, l.text, l.oldNo ?? null, l.newNo ?? null]),
    [
      ['ctx', 'one', 1, 1],
      ['del', 'two', 2, null],
      ['add', 'TWO', null, 2],
      ['ctx', 'three', 3, 3],
      ['gap', '', null, null],
      ['ctx', 'forty', 40, 40],
      ['add', 'added', null, 41],
      ['ctx', 'forty-one', 41, 42],
    ],
  )
  assert.equal(parseUnifiedDiff('Binary files a/x.png and b/x.png differ\n'), null)
})

test('a new file is all added lines', () => {
  const got = addedFile('a\nb\n')!
  assert.deepEqual(got.lines.map((l) => [l.kind, l.text, l.newNo]), [['add', 'a', 1], ['add', 'b', 2]])
  assert.equal(addedFile(''), null)
})

test('only paths inside the folder are taken', () => {
  for (const ok of ['a.ts', 'src/a.ts', 'src\\a.ts', '.github/x.yml', 'a..b.ts']) assert.equal(insidePath(ok), true, ok)
  for (const bad of ['', '../x', 'src/../../x', '/etc/passwd', '\\x', 'C:/x', 'c:x', 'a\0b']) assert.equal(insidePath(bad), false, bad)
})

test('the totals count both groups', () => {
  const totals = changeTotals({ uncommitted: [{ path: 'a', added: 2, removed: 1 }], committed: [{ path: 'b', added: 10, removed: 0 }, { path: 'c.png', added: 0, removed: 0, binary: true }], base: 'origin/main' })
  assert.deepEqual(totals, { added: 12, removed: 1, files: 3 })
})

test('the line breakdown groups both sets of changes and gives generated paths precedence', () => {
  const changes = {
    uncommitted: [
      { path: 'src/app.ts', added: 3, removed: 2 },
      { path: 'src/app.spec.ts', added: 8, removed: 0 },
      { path: 'e2e/__generated__/fixtures.ts', added: 20, removed: 10 },
    ],
    committed: [
      { path: 'README.md', added: 1, removed: 1 },
      { path: 'tests/config.py', added: 5, removed: 2 },
      { path: 'pnpm-lock.yaml', added: 30, removed: 12 },
      { path: 'logo.png', added: 0, removed: 0, binary: true as const },
    ],
    base: 'origin/main',
  }
  assert.deepEqual(changeLineBreakdown(changes), {
    source: { added: 4, removed: 3 },
    tests: { added: 13, removed: 2 },
    generated: { added: 50, removed: 22 },
  })
})

test('a submodule with changes only inside it is told from one at another commit', () => {
  const row = (to: string, path: string) => `:160000 160000 fb0307e ${to} M\0${path}\0`
  const out = row('fb0307e', 'libs/ui') + row('0000000', 'libs/api') + '0\t0\tlibs/ui\0' + '1\t1\tlibs/api\0'
  assert.deepEqual(parseNumstat(out), [
    { path: 'libs/ui', added: 0, removed: 0, submodule: true, insideOnly: true },
    { path: 'libs/api', added: 1, removed: 1, submodule: true },
  ])
})
