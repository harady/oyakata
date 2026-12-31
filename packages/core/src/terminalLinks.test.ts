import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileLinkPosition, fileLinkTarget, findPathsInLine, isNetworkPath, pathPieces, runsWhenOpened } from './index.ts'

test('files that run when opened are told apart from those that are only shown', () => {
  for (const p of ['scripts/setup.cmd', 'C:\\tools\\a.EXE', 'x/run.ps1', 'a.lnk', 'b.url', 'c.hta', 'install.sh', 'App.app/', 'tools/build.py', 'gen.rb', 'x.pl', 'a.php', 'm.ahk']) {
    assert.equal(runsWhenOpened(p), true, p)
  }
  // Installers, disk images, remote desktop and theme files, and pages that open another file.
  for (const p of ['a.msix', 'b.appinstaller', 'c.diagcab', 'd.rdp', 'e.theme', 'f.iso', 'g.vhdx', 'h.webloc', 'i.fileloc', 'j.flatpakref',
    'k.wsb', 'l.ins', 'm.hlp', 'n.accde', 'o.udl', 'p.ps2xml', 'q.msh1', 'r.vbp', 's.printerexport', 't.appcontent-ms', 'u.action', 'v.kext']) {
    assert.equal(runsWhenOpened(p), true, p)
  }
  // A stream of a file (Windows), whatever its name ends with.
  for (const p of ['C:\\work\\tool.exe::$DATA', 'C:\\work\\notes.txt:tool.exe', 'C:\\work\\notes.txt:hidden']) assert.equal(runsWhenOpened(p), true, p)
  // Dots and spaces at the end of a name, which Windows leaves out.
  for (const p of ['C:\\work\\tool.exe.', 'tool.cmd ', 'tool.bat . .']) assert.equal(runsWhenOpened(p), true, p)
  for (const p of ['notes.txt.', '...', 'src/app.ts', 'README.md', 'notes.txt', 'Makefile', '.bashrc', 'data.json', 'C:\\work\\notes.txt']) assert.equal(runsWhenOpened(p), false, p)
  // The extensions the computer runs (Windows' PATHEXT), with or without their dot.
  assert.equal(runsWhenOpened('tool.oyk', ['.COM', '.OYK']), true)
  assert.equal(runsWhenOpened('tool.oyk', ['.COM']), false)
})

const paths = (text: string) => findPathsInLine(text).map((p) => [text.slice(p.start, p.end), p.path, p.line, p.column])

test('paths in terminal output are found with their line and column', () => {
  assert.deepEqual(paths('Edited src/app.ts and docs/a.md.'), [
    ['src/app.ts', 'src/app.ts', undefined, undefined],
    ['docs/a.md', 'docs/a.md', undefined, undefined],
  ])
  assert.deepEqual(paths('  at C:\\work\\app\\main.ts:12:5'), [['C:\\work\\app\\main.ts:12:5', 'C:\\work\\app\\main.ts', 12, 5]])
  assert.deepEqual(paths('error in ./lib/x.js:7'), [['./lib/x.js:7', './lib/x.js', 7, undefined]])
  assert.deepEqual(paths('cat /home/me/notes.txt'), [['/home/me/notes.txt', '/home/me/notes.txt', undefined, undefined]])
  assert.deepEqual(paths('see ..\\README.md'), [['..\\README.md', '..\\README.md', undefined, undefined]])
})

test('commands, web addresses and words with a slash are not paths', () => {
  assert.deepEqual(paths('Run /compact to make room'), [])
  assert.deepEqual(paths('open https://example.com/docs/a.html now'), [])
  assert.deepEqual(paths('either and/or works'), [])
  assert.deepEqual(paths('x=abc/def.ts'), [])
})

test('names with $, ! and brackets are paths, as used by shells, Go and web frameworks', () => {
  assert.deepEqual(paths('see app/[id]/page.tsx now'), [['app/[id]/page.tsx', 'app/[id]/page.tsx', undefined, undefined]])
  assert.deepEqual(paths('at src/routes/[...slug]/+page.svelte:4'), [['src/routes/[...slug]/+page.svelte:4', 'src/routes/[...slug]/+page.svelte', 4, undefined]])
  assert.deepEqual(paths('cat /tmp/$cache/a.txt'), [['/tmp/$cache/a.txt', '/tmp/$cache/a.txt', undefined, undefined]])
  assert.deepEqual(paths('C:\\work\\$Recycle\\a.txt:3'), [['C:\\work\\$Recycle\\a.txt:3', 'C:\\work\\$Recycle\\a.txt', 3, undefined]])
  assert.deepEqual(paths('/go/pkg/mod/github.com/!burnt!sushi/toml@v1.2.0/decode.go:9'), [
    ['/go/pkg/mod/github.com/!burnt!sushi/toml@v1.2.0/decode.go:9', '/go/pkg/mod/github.com/!burnt!sushi/toml@v1.2.0/decode.go', 9, undefined],
  ])
})

test('a ! or a bracket in a sentence is not taken for part of a path', () => {
  // The path is as before: a mark around it, or after it, is not in it.
  assert.deepEqual(paths('Done! Edited src/app.ts!'), [['src/app.ts', 'src/app.ts', undefined, undefined]])
  assert.deepEqual(paths('(see [src/app.ts:12]) and [docs/a.md].'), [
    ['src/app.ts:12', 'src/app.ts', 12, undefined],
    ['docs/a.md', 'docs/a.md', undefined, undefined],
  ])
  assert.deepEqual(paths('a[0] and b[i]/c are not files'), [])
  assert.deepEqual(paths('Run /compact! then /help]'), [])
})

test('a grep -n context line names its file and the line it shows', () => {
  // Each reading of a text as [text, path, line], the first being the one to try first.
  const readings = (text: string) =>
    findPathsInLine(text).map((p) => [p, ...(p.others ?? [])].map((r) => [text.slice(r.start, r.end), r.path, r.line]))
  assert.deepEqual(readings('src/app.ts-12-const x = 1'), [[['src/app.ts-12', 'src/app.ts', 12]]])
  assert.deepEqual(readings('./Makefile-7-all: build'), [[['./Makefile-7', './Makefile', 7]]])
  // The match line of the same grep keeps its colon form.
  assert.deepEqual(readings('src/app.ts:12:const x = 1'), [[['src/app.ts:12', 'src/app.ts', 12]]])
  // A name with a number between dashes may be a file by that name: it comes first, then the cut.
  assert.deepEqual(readings('/data/report-2024-final.md'), [
    [['/data/report-2024-final.md', '/data/report-2024-final.md', undefined], ['/data/report-2024', '/data/report', 2024]],
  ])
  // A number between dashes in a folder or a file name, then a real line marker: every cut is given.
  assert.deepEqual(readings('/w/folder-1-test/app.ts-12-text'), [
    [
      ['/w/folder-1-test/app.ts-12-text', '/w/folder-1-test/app.ts-12-text', undefined],
      ['/w/folder-1-test/app.ts-12', '/w/folder-1-test/app.ts', 12],
      ['/w/folder-1', '/w/folder', 1],
    ],
  ])
  assert.deepEqual(readings('/w/app-3-b.ts-12-x')[0]!.map((r) => r[2]), [undefined, 12, 3])
  // What is printed after the line marker, a colon and a number among it, does not take the link away.
  assert.deepEqual(readings('/w/app.ts-12-time:42'), [
    [['/w/app.ts-12-time:42', '/w/app.ts-12-time', 42], ['/w/app.ts-12', '/w/app.ts', 12]],
  ])
  // A longer name that is cut first: the file whose name is the start of another is tried last.
  assert.deepEqual(readings('/d/report-2024-final.md-12-time:42')[0]!.map((r) => [r[1], r[2]]), [
    ['/d/report-2024-final.md-12-time', 42],
    ['/d/report-2024-final.md', 12],
    ['/d/report', 2024],
  ])
  // An explicit position in a name is kept as it is.
  assert.deepEqual(readings('/w/app.ts:7:3 and more'), [[['/w/app.ts:7:3', '/w/app.ts', 7]]])
  // Only at the start of a line, where grep prints it.
  assert.deepEqual(readings('see src/app.ts-12-const x'), [[['src/app.ts', 'src/app.ts', undefined]]])
  assert.deepEqual(readings('-12-text'), [])
})

test('a link in a message points to a file only when it names one on this computer', () => {
  assert.equal(fileLinkTarget('src/app.ts'), 'src/app.ts')
  assert.equal(fileLinkTarget('src/app.ts#L12C5'), 'src/app.ts')
  assert.deepEqual(fileLinkPosition('src/app.ts#L12C5'), { line: 12, column: 5 })
  assert.deepEqual(fileLinkPosition('src/app.ts#L12'), { line: 12, column: 1 })
  for (const href of ['a.ts#intro', 'a.ts#L0C5', 'a.ts#L12C0', 'a.ts#L12C10000000000000000']) {
    assert.equal(fileLinkPosition(href), undefined)
  }
  assert.equal(fileLinkTarget('src/app.ts:12'), 'src/app.ts')
  assert.equal(fileLinkTarget('docs/a.md#intro'), 'docs/a.md')
  assert.equal(fileLinkTarget('docs/a%20b.md'), 'docs/a b.md')
  assert.equal(fileLinkTarget('C:\\work\\a.ts'), 'C:\\work\\a.ts')
  assert.equal(fileLinkTarget('C:/work/a.ts:3:1'), 'C:/work/a.ts')
  for (const href of ['https://example.com/a.md', 'mailto:me@example.com', 'javascript:alert(1)', 'file:///C:/a.txt', '#intro', '', undefined]) assert.equal(fileLinkTarget(href), null, String(href))
  // Another computer's files are never looked at.
  for (const href of ['//host/share/a.txt', '\\\\host\\share\\a.txt', '%5C%5Chost%5Cshare%5Ca.txt', '\\\\?\\UNC\\host\\share\\a.txt', '/\\host/a.txt']) assert.equal(fileLinkTarget(href), null, href)
  assert.equal(isNetworkPath('\\\\host\\a'), true)
  assert.equal(isNetworkPath('C:\\a'), false)
})

test('names in other scripts are paths, and the sentence around them is not', () => {
  // Each reading of a path, the one to try first in front.
  const readings = (text: string) => findPathsInLine(text).map((p) => [p, ...(p.others ?? [])].map((r) => text.slice(r.start, r.end)))
  assert.deepEqual(readings('docs/設計.md'), [['docs/設計.md']])
  assert.deepEqual(readings('docs/設計.mdを見て'), [['docs/設計.md']])
  assert.deepEqual(readings('「資料/サーバー・設定.md」'), [['資料/サーバー・設定.md', '/サーバー・設定.md']])
  assert.deepEqual(readings('cafés/menú.txt'), [['cafés/menú.txt']])
  assert.deepEqual(readings('app/[設計]/a.ts'), [['app/[設計]/a.ts']])
  assert.deepEqual(readings('docs/v1.2版.md'), [['docs/v1.2版.md', 'docs/v1.2']])
  // The folder such a path begins with is not offered in its place.
  assert.deepEqual(readings('C:\\Users\\me\\デスクトップ\\a.png を見て'), [['C:\\Users\\me\\デスクトップ\\a.png']])
  // The sentence may go on without a space on either side: what is on disk tells.
  assert.deepEqual(readings('変更はsrc/設計.mdです'), [['変更はsrc/設計.md', 'src/設計.md']])
  assert.deepEqual(readings('変更はsrc/app.ts:12です'), [['変更はsrc/app.ts:12', 'src/app.ts:12']])
  assert.deepEqual(readings('/home/me/Makefileを見て'), [['/home/me/Makefileを見て', '/home/me/Makefile']])
  assert.deepEqual(readings('変更は/home/私/a.ts'), [['変更は/home/私/a.ts', '/home/私/a.ts']])
  // More than one, joined by a word.
  assert.deepEqual(readings('docs/a.mdとdocs/設計.mdとsrc/b.ts'), [['docs/a.md'], ['docs/設計.md'], ['src/b.ts']])
  const placed = findPathsInLine('docs/設計.md:3:4')[0]!
  assert.deepEqual([placed.path, placed.line, placed.column], ['docs/設計.md', 3, 4])
  // Commands, web addresses and words with a slash are not paths here either.
  for (const text of ['/compactを実行', 'または/そして', 'AとB/C', 'https://example.com/資料/a.md を']) assert.deepEqual(readings(text), [], text)
})

test('a chat gives each reading of such a path, by where it is in the words', () => {
  assert.deepEqual(pathPieces('先にdocs/設計.mdを見て'), [
    { text: '先にdocs/設計.md', path: '先にdocs/設計.md', others: [{ start: 2, end: 12, path: 'docs/設計.md' }] },
    { text: 'を見て' },
  ])
  assert.deepEqual(pathPieces('docs/設計.md'), [{ text: 'docs/設計.md', path: 'docs/設計.md' }])
})

test('a very long line of such text is read quickly', () => {
  for (const text of ['あ'.repeat(20_000) + '/a', 'あい/'.repeat(5_000), 'aあ.b'.repeat(5_000) + '/', '変更は設計にあります。a/b '.repeat(2_000)]) {
    const began = performance.now()
    findPathsInLine(text)
    assert.ok(performance.now() - began < 2_000)
  }
})

test('a chat message is cut into plain words and the file paths it names', () => {
  assert.deepEqual(pathPieces('See src/app.ts:12 and docs/notes.md.'), [
    { text: 'See ' },
    { text: 'src/app.ts:12', path: 'src/app.ts', position: { line: 12, column: 1 } },
    { text: ' and ' },
    { text: 'docs/notes.md', path: 'docs/notes.md' },
    { text: '.' },
  ])
  assert.deepEqual(pathPieces('one\nC:\\work\\a.txt'), [{ text: 'one\n' }, { text: 'C:\\work\\a.txt', path: 'C:\\work\\a.txt' }])
  // Web addresses and commands stay words.
  assert.deepEqual(pathPieces('Run /compact, then see https://example.com/a/b.html'), [{ text: 'Run /compact, then see https://example.com/a/b.html' }])
  assert.deepEqual(pathPieces(''), [])
})
